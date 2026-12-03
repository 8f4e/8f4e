import type {
	DirectiveArgumentEdit,
	EditorCodeBlock,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	EditorProjectSnapshot,
	EventDispatcher,
	ProjectChangeDetails,
	ProjectEditOptions,
	ProjectEditPlan,
	ProjectEditResult,
	ProjectLevel,
	ProjectSourceBlock,
	ProjectTransactions,
	State,
} from '@8f4e/editor-state-types';
import { createChildProjectGroupPath, type ProjectObjectModel, ROOT_PROJECT_GROUP_PATH } from '@8f4e/language-spec';
import type { StateManager } from '@8f4e/state-manager';
import { isOrdinaryCommentLine } from '../directives/directiveRecords';
import { replaceDirectiveArguments } from '../directives/editing/replaceDirectiveArguments';
import resolveProjectDirectives from '../directives/global/resolveProjectDirectives';
import { LongDirectiveArguments } from '../directives/longDirectiveArguments';
import type { LayoutCoordinator } from '../layout/blockLayoutCoordinator';
import {
	cancelPendingProjectViewport,
	placeCurrentProjectViewport,
	rememberCurrentProjectViewport,
} from '../viewport/updateViewport';
import { createEditorCodeBlock } from './blocks/createEditorCodeBlock';
import getCodeBlockNameFromSource from './blocks/getCodeBlockNameFromSource';
import {
	prepareProjectSourceMetadata,
	refreshBlockSourceMetadata,
	rememberEntry,
} from './blocks/refreshSourceMetadata';
import { supportsExecutionEntry } from './entries/supportsExecutionEntry';
import {
	generateEnvironmentSource,
	groupEnvironmentContributions,
	isEnvironmentSource,
	isGeneratedEnvironmentBlock,
} from './generatedEnvironment';
import type { ProjectMembership } from './membership';
import { reconstructProject } from './reconstruction';
import { captureProjectSnapshot, snapshotFromProjectModel } from './snapshots';
import { walkProjectBlocks, walkProjectLevels } from './tree';

const generatedChange = { kind: 'generated' } as const satisfies ProjectChangeDetails;

/** A structural plan conflict detected before beginning a mutation. */
export class ProjectEditPlanError extends Error {
	constructor(
		public readonly code: 'detached_block' | 'detached_project' | 'deleted_block' | 'deleted_project',
		message: string
	) {
		super(message);
		this.name = 'ProjectEditPlanError';
	}
}

/** Internal mutation service; replacing the project remains a core lifecycle operation. */
export interface ProjectTransactionService extends ProjectTransactions {
	load(project: ProjectObjectModel): void;
}

interface SourceBefore {
	code: string[];
	entry: string | undefined;
}

interface Mutation {
	before: Map<EditorCodeBlock, SourceBefore>;
	insertedBlocks: EditorCodeBlock[];
	collections: Set<ProjectLevel>;
	longArgumentChanged?: boolean;
	placeProject?: ProjectLevel;
}

function sameSource(first: readonly string[], second: readonly string[]): boolean {
	return first.length === second.length && first.every((line, index) => line === second[index]);
}

function sourceAffectsCompilation(before: readonly string[], after: readonly string[]): boolean {
	return (
		before.length !== after.length ||
		before.some(
			(line, index) => line !== after[index] && (!isOrdinaryCommentLine(line) || !isOrdinaryCommentLine(after[index]))
		)
	);
}

function rememberSource(mutation: Mutation, block: EditorCodeBlock): void {
	if (!mutation.before.has(block)) {
		mutation.before.set(block, { code: block.code, entry: block.entry });
	}
}

/** Find the surviving visible level if the batch deletes one of its owning groups. */
function survivingProject(
	project: ProjectLevel,
	current: ProjectLevel,
	deletes: ReadonlySet<EditorCodeBlock>
): ProjectLevel | undefined {
	if (project === current) return project;
	for (const block of project.blocks) {
		if (!block.childLevel) continue;
		const found = survivingProject(block.childLevel, current, deletes);
		if (found) return deletes.has(block) ? project : found;
	}
}

/**
 * Own source mutation and settlement. Configuration is derived from authored source;
 * synchronous environment contributions are collected before materializing generated source.
 * Layout and completion events consume the settled blocks, never command source derivation.
 */
export function createProjectTransactionService(
	store: StateManager<State>,
	events: EventDispatcher,
	membership: ProjectMembership,
	coordinator: LayoutCoordinator,
	getConfigSchemas: () => EditorConfigSchemaContributionRegistry
): ProjectTransactionService & { refreshConfig: () => void } {
	const state = store.getState();
	const projectState = state.project;
	let longArguments = new LongDirectiveArguments();
	projectState.longDirectiveArguments = longArguments.values;
	let projectLoaded = false;
	let active = false;
	let configPending = false;
	let environmentPending = false;

	const collectChanges = (mutation: Mutation) => {
		let compilation = mutation.collections.size > 0;
		let changed = compilation || mutation.longArgumentChanged === true;
		for (const [block, before] of mutation.before) {
			if (!sameSource(before.code, block.code)) {
				changed = true;
				compilation ||= sourceAffectsCompilation(before.code, block.code);
			} else {
				block.code = before.code;
			}
			if (before.entry !== block.entry) {
				changed = true;
				compilation = true;
			}
		}
		return { changed, compilation };
	};

	const setSource = (mutation: Mutation, block: EditorCodeBlock, code: string[]): boolean => {
		if (sameSource(code, block.code)) return false;
		rememberSource(mutation, block);
		block.code = code;
		return true;
	};

	const materializeEnvironment = (mutation: Mutation) => {
		if (!projectLoaded) return;
		const root = projectState.rootLevel;
		const contributions = groupEnvironmentContributions(state.envConstantContributions);
		const changedCollections = new Set<ProjectLevel>();
		const changedBlocks: EditorCodeBlock[] = [];
		for (const level of walkProjectLevels(root)) {
			const environment = level.blocks.find(isGeneratedEnvironmentBlock);
			// A group with an incomplete name can temporarily have the root path.
			const scoped =
				level !== root && level.path === ROOT_PROJECT_GROUP_PATH ? [] : (contributions.get(level.path) ?? []);
			if (level !== root && scoped.length === 0) {
				if (!environment) continue;
				level.blocks.splice(level.blocks.indexOf(environment), 1);
				if (level.selectedBlock === environment) {
					if (level === projectState.activeLevel) store.set('project.activeLevel.selectedBlock', undefined);
					else level.selectedBlock = undefined;
				}
				mutation.collections.add(level);
				changedCollections.add(level);
				continue;
			}
			const source = generateEnvironmentSource(scoped);
			if (!environment) {
				const block = createEditorCodeBlock({
					code: source,
					name: 'env',
					projectPath: level.path,
					readOnly: true,
					creationIndex: projectState.nextCodeBlockCreationIndex++,
				});
				refreshBlockSourceMetadata(block);
				// Keep generated source behind overlapping authored blocks.
				level.blocks.unshift(block);
				mutation.collections.add(level);
				changedCollections.add(level);
			} else if (setSource(mutation, environment, source)) {
				refreshBlockSourceMetadata(environment);
				changedBlocks.push(environment);
			}
		}
		if (changedCollections.size > 0) membership.reset(root);
		for (const level of changedCollections) coordinator.refreshProject(level);
		coordinator.refreshBlocks(changedBlocks);
	};

	const settlePending = (mutation: Mutation) => {
		let initialMode: EditorMode | undefined;
		// A schema may be registered synchronously while resolving configuration. Only
		// schema changes repeat that phase; generated source cannot feed it back.
		while (configPending) {
			configPending = false;
			initialMode = resolveProjectDirectives(store, getConfigSchemas());
		}
		if (environmentPending) {
			environmentPending = false;
			materializeEnvironment(mutation);
		}
		return initialMode;
	};

	const publish = (mutation: Mutation, change: ProjectChangeDetails): boolean => {
		const { changed, compilation } = collectChanges(mutation);
		const force = change.kind === 'restore' || change.kind === 'replace';
		if (!changed && !force) return false;
		if (compilation || force) store.set('compilerInputRevision', state.compilerInputRevision + 1);
		store.set('projectChange', { revision: state.projectChange.revision + 1, ...change });
		// Project-change subscribers may contribute synchronous layout before placement.
		if (mutation.placeProject === projectState.activeLevel) placeCurrentProjectViewport(state, events);
		return true;
	};

	const settle = (work: (mutation: Mutation) => void): Mutation => {
		const mutation: Mutation = { before: new Map(), insertedBlocks: [], collections: new Set() };
		coordinator.batch(() => {
			work(mutation);
			settlePending(mutation);
		});
		// Settle source before notifying downstream collection observers.
		while (configPending || environmentPending) coordinator.batch(() => settlePending(mutation));
		if (mutation.collections.has(projectState.activeLevel)) {
			store.set('project.activeLevel.blocks', projectState.activeLevel.blocks);
		}
		return mutation;
	};

	const finishMutation = (work: (mutation: Mutation) => void, change: ProjectChangeDetails) => {
		if (active) throw new Error('Cannot start a project edit during another project edit');
		active = true;
		try {
			const mutation = settle(work);
			const changed = publish(mutation, change);
			// Contributions from completion observers belong to a follow-up operation,
			// never a nested publication that can interrupt history or persistence.
			while (configPending || environmentPending) {
				const followUp = settle(() => {
					if (configPending) coordinator.refreshProject(projectState.activeLevel);
				});
				publish(followUp, generatedChange);
			}
			return { changed, insertedBlocks: mutation.insertedBlocks };
		} catch (error) {
			coordinator.clearPending();
			throw error;
		} finally {
			active = false;
			configPending = false;
			environmentPending = false;
		}
	};

	const createBlock = (source: ProjectSourceBlock, project: ProjectLevel): EditorCodeBlock => {
		const code = [...source.code];
		const name = getCodeBlockNameFromSource(code);
		const block = createEditorCodeBlock({
			code,
			name,
			projectPath: project.path,
			creationIndex: projectState.nextCodeBlockCreationIndex++,
			entry: source.entry,
		});
		if (source.childLevel) {
			const child: ProjectLevel = {
				path: createChildProjectGroupPath(project.path, name),
				entries: [...source.childLevel.entries],
				blocks: [],
			};
			child.blocks = source.childLevel.blocks
				.filter(sourceBlock => !isEnvironmentSource(sourceBlock.code))
				.map(sourceBlock => createBlock(sourceBlock, child));
			block.childLevel = child;
		}
		return block;
	};

	const updateLongArguments = (mutation: Mutation, updates: ReadonlyMap<string, string>) => {
		const changed = new Set<string>();
		for (const [reference, value] of updates) {
			if (longArguments.set(reference, value)) changed.add(reference);
		}
		if (!changed.size) return;
		mutation.longArgumentChanged = true;
		const affected = [...walkProjectBlocks(projectState.rootLevel)].filter(block =>
			block.parsedDirectives.some(directive =>
				directive.longArgumentReferences?.some(reference => reference !== undefined && changed.has(reference))
			)
		);
		for (const block of affected) refreshBlockSourceMetadata(block, projectState.longDirectiveArguments);
		configPending = true;
		coordinator.refreshBlocks(affected);
	};

	const apply = (
		plan: ProjectEditPlan,
		{ history = 'debounced' }: ProjectEditOptions = {},
		longArgumentUpdates?: ReadonlyMap<string, string>
	): ProjectEditResult => {
		if (active) throw new Error('Cannot start a project edit during another project edit');
		const requestedInserts = plan.inserts ?? [];
		const updates = (plan.updates ?? []).filter(({ codeBlock }) => !codeBlock.readOnly);
		const deletes = new Set(
			(plan.deletes ?? []).filter(block => !block.readOnly && membership.getOwner(block) !== undefined)
		);
		const removedLevels = new Set<ProjectLevel>();
		for (const block of deletes) {
			if (block.childLevel) for (const level of walkProjectLevels(block.childLevel)) removedLevels.add(level);
		}
		// Deleting a group already removes its descendants from the attached project.
		for (const block of deletes) {
			if (removedLevels.has(membership.getOwner(block)!)) deletes.delete(block);
		}
		// Check project-tree preconditions before allocating IDs or touching any live
		// source. Source contents (including incomplete declarations) remain editable.
		for (const { codeBlock } of updates) {
			const owner = membership.getOwner(codeBlock);
			if (!owner) throw new ProjectEditPlanError('detached_block', 'Cannot update a detached block');
			if (deletes.has(codeBlock) || removedLevels.has(owner)) {
				throw new ProjectEditPlanError('deleted_block', 'Cannot update a block being deleted');
			}
		}
		for (const { targetLevel } of requestedInserts) {
			if (!membership.hasProject(targetLevel)) {
				throw new ProjectEditPlanError('detached_project', 'Cannot insert into a detached project level');
			}
			if (removedLevels.has(targetLevel)) {
				throw new ProjectEditPlanError('deleted_project', 'Cannot insert into a project group being deleted');
			}
		}
		// Generated blocks exclusively own each scope's constants env namespace.
		// Authored attempts to create one are no-ops, like edits to the read-only owner.
		const inserts = requestedInserts.filter(({ source }) => !isEnvironmentSource(source.code));
		// Combine repeated updates before comparing actual candidate source, rather than
		// publishing transient changes or invalidating unchanged block identities.
		const candidates = new Map<EditorCodeBlock, { code?: string[]; entry?: string }>();
		for (const { codeBlock, code, entry } of updates) {
			const update = candidates.get(codeBlock) ?? {};
			if (code !== undefined) update.code = [...code];
			if (entry !== undefined) update.entry = entry;
			candidates.set(codeBlock, update);
		}
		for (const [block, update] of candidates) {
			if (update.code && isEnvironmentSource(update.code)) {
				candidates.delete(block);
				continue;
			}
			if (update.code && sameSource(update.code, block.code)) delete update.code;
			if (update.code === undefined && !supportsExecutionEntry(block)) delete update.entry;
			if (update.entry === block.entry) delete update.entry;
			if (update.code === undefined && update.entry === undefined) candidates.delete(block);
		}
		if (!candidates.size && !inserts.length && !deletes.size) {
			return longArgumentUpdates?.size
				? finishMutation(mutation => updateLongArguments(mutation, longArgumentUpdates), { kind: 'longArgument' })
				: { changed: false, insertedBlocks: [] };
		}

		return finishMutation(
			mutation => {
				if (history === 'checkpoint') events.dispatch('beforeProjectEdit');
				const currentProject = projectState.activeLevel;
				const nextProject = deletes.size
					? survivingProject(projectState.rootLevel, currentProject, deletes)!
					: currentProject;
				const viewChanged = nextProject !== currentProject;
				if (viewChanged) {
					rememberCurrentProjectViewport(state);
					cancelPendingProjectViewport(state);
				}
				const editedBlocks: EditorCodeBlock[] = [];
				for (const [block, update] of candidates) {
					if (update.code && setSource(mutation, block, update.code)) editedBlocks.push(block);
				}
				let groupScopesChanged = removedLevels.size > 0;
				for (const block of editedBlocks) {
					const previousPath = block.childLevel?.path;
					refreshBlockSourceMetadata(block, projectState.longDirectiveArguments);
					longArguments.reserveMissingReferences(block.parsedDirectives);
					if (block.childLevel && block.childLevel.path !== previousPath) groupScopesChanged = true;
				}
				for (const [block, update] of candidates) {
					// Requested entries apply to the final source type, not an intermediate
					// incomplete draft or the type before the source edit.
					if (update.entry !== undefined && supportsExecutionEntry(block)) {
						rememberSource(mutation, block);
						block.entry = update.entry;
					}
					rememberEntry(membership.getOwner(block)!, block);
				}
				for (const block of deletes) {
					const owner = membership.getOwner(block)!;
					mutation.collections.add(owner);
					owner.blocks.splice(owner.blocks.indexOf(block), 1);
					// Publish clearing the current selection only once the whole edit is applied.
					if ((owner !== currentProject || viewChanged) && owner.selectedBlock === block)
						owner.selectedBlock = undefined;
				}
				const insertedByLevel = new Map<ProjectLevel, EditorCodeBlock[]>();
				for (const { targetLevel, source } of inserts) {
					const block = createBlock(source, targetLevel);
					targetLevel.blocks.push(block);
					mutation.insertedBlocks.push(block);
					mutation.collections.add(targetLevel);
					if (block.childLevel) groupScopesChanged = true;
					const added = insertedByLevel.get(targetLevel) ?? [];
					added.push(block);
					insertedByLevel.set(targetLevel, added);
				}
				if (mutation.collections.size > 0) membership.reset(projectState.rootLevel);
				for (const [level, blocks] of insertedByLevel) {
					prepareProjectSourceMetadata(level, blocks, projectState.longDirectiveArguments);
					// A hidden project's usable positions are still derived from authored grid coordinates.
					for (const block of blocks.flatMap(block => [
						block,
						...(block.childLevel ? [...walkProjectBlocks(block.childLevel)] : []),
					])) {
						longArguments.reserveMissingReferences(block.parsedDirectives);
						block.x = block.gridX * state.viewport.vGrid;
						block.y = block.gridY * state.viewport.hGrid;
					}
				}
				if (viewChanged) {
					store.set('project.activeLevel', nextProject);
					mutation.placeProject = nextProject;
				} else if (currentProject.selectedBlock && deletes.has(currentProject.selectedBlock)) {
					store.set('project.activeLevel.selectedBlock', undefined);
				}
				configPending = true;
				// Group insertion, deletion and renaming can change which scope owns a contribution.
				if (groupScopesChanged) environmentPending = true;
				coordinator.refreshBlocks(editedBlocks);
				for (const project of mutation.collections) {
					// The layout tracker already queued the destination when the active level changed.
					if (!viewChanged || project !== nextProject) coordinator.refreshProject(project);
				}
				if (longArgumentUpdates?.size) updateLongArguments(mutation, longArgumentUpdates);
			},
			{ kind: 'edit', history }
		);
	};

	const setDirectiveArguments = (edits: readonly DirectiveArgumentEdit[], options?: ProjectEditOptions): boolean => {
		if (active) throw new Error('Cannot start a project edit during another project edit');
		const byBlock = new Map<EditorCodeBlock, Map<number, Map<number, DirectiveArgumentEdit>>>();
		for (const edit of edits) {
			const { codeBlock, directive, argumentIndex } = edit;
			if (codeBlock.readOnly) continue;
			let byLine = byBlock.get(codeBlock);
			if (!byLine) byBlock.set(codeBlock, (byLine = new Map()));
			let byIndex = byLine.get(directive.sourceLineIndex);
			if (!byIndex) byLine.set(directive.sourceLineIndex, (byIndex = new Map()));
			byIndex.set(argumentIndex, edit);
		}
		const updates: { codeBlock: EditorCodeBlock; code: string[] }[] = [];
		const longArgumentUpdates = new Map<string, string>();
		for (const [codeBlock, byLine] of byBlock) {
			let code = codeBlock.code;
			// Rewriting a continuation must not shift later edit targets.
			for (const [row, byIndex] of [...byLine].sort(([first], [second]) => second - first)) {
				const directive = codeBlock.parsedDirectives.find(directive => directive.sourceLineIndex === row)!;
				const args: string[] = [];
				const count = Math.max(directive.args.length, ...[...byIndex.keys()].map(index => index + 1));
				let sourceChanged = false;
				for (let index = 0; index < count; index++) {
					const reference = directive.longArgumentReferences?.[index];
					const previous = reference ?? directive.args[index];
					const edit = byIndex.get(index);
					if (!edit) {
						if (previous !== undefined) args.push(previous);
						continue;
					}
					const { value, preferReference } = edit;
					if (value === undefined) {
						sourceChanged ||= previous !== undefined;
					} else if (reference !== undefined) {
						longArgumentUpdates.set(reference, value);
						args.push(reference);
					} else if (preferReference) {
						args.push(longArguments.create(value));
						sourceChanged = true;
					} else {
						args.push(value);
						sourceChanged ||= previous !== value;
					}
				}
				if (sourceChanged) code = replaceDirectiveArguments(code, row, args);
			}
			if (code !== codeBlock.code) updates.push({ codeBlock, code });
		}
		return apply({ updates }, options, longArgumentUpdates).changed;
	};

	const install = (snapshot: EditorProjectSnapshot, replacementArguments?: LongDirectiveArguments): void => {
		const kind = replacementArguments === undefined ? 'restore' : 'replace';
		finishMutation(
			mutation => {
				if (replacementArguments !== undefined) {
					events.dispatch('projectWillReplace');
					longArguments = replacementArguments;
					projectState.longDirectiveArguments = longArguments.values;
				}
				const sameProject = kind !== 'replace';
				if (sameProject) rememberCurrentProjectViewport(state);
				cancelPendingProjectViewport(state);
				const reconstructed = reconstructProject(
					snapshot,
					state.viewport,
					projectState.longDirectiveArguments,
					sameProject ? projectState : undefined
				);
				const { rootLevel, activeLevel, nextCodeBlockCreationIndex } = reconstructed;
				projectState.nextCodeBlockCreationIndex = nextCodeBlockCreationIndex;
				projectLoaded = true;
				membership.reset(rootLevel);
				coordinator.clearPending();
				store.set('project.rootLevel', rootLevel);
				store.set('project.activeLevel', activeLevel);
				configPending = true;
				environmentPending = true;
				const initialMode = settlePending(mutation);
				if (kind === 'replace') store.set('editorMode', initialMode ?? 'view');
				mutation.placeProject = activeLevel;
			},
			{ kind }
		);
	};
	const load = (project: ProjectObjectModel): void => {
		const { snapshot, longDirectiveArguments } = snapshotFromProjectModel(project);
		install(snapshot, longDirectiveArguments);
	};
	const capture = () => captureProjectSnapshot(projectState);
	const restore = (snapshot: EditorProjectSnapshot): void => install(snapshot);

	const refreshConfig = () => {
		if (active) {
			configPending = true;
			return;
		}
		finishMutation(() => {
			configPending = true;
			coordinator.refreshProject(projectState.activeLevel);
		}, generatedChange);
	};

	store.subscribe('envConstantContributions', () => {
		if (active) {
			environmentPending = true;
			return;
		}
		finishMutation(() => {
			environmentPending = true;
		}, generatedChange);
	});
	return { apply, load, capture, restore, setDirectiveArguments, refreshConfig };
}
