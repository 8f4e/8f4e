import type {
	DirectiveArgumentEdit,
	EditorCodeBlock,
	EditorConfigProvider,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	EditorProjectSnapshot,
	EventDispatcher,
	ProjectChangeDetails,
	ProjectEditOptions,
	ProjectEditPlan,
	ProjectEditResult,
	ProjectLevel,
	ProjectTransactions,
	State,
} from '@8f4e/editor-state-types';
import type { ProjectObjectModel } from '@8f4e/language-spec';
import type { StateManager } from '@8f4e/state-manager';
import { planDirectiveArgumentEdits } from '../directives/editing/planDirectiveArgumentEdits';
import createProjectDirectiveResolver from '../directives/global/resolveProjectDirectives';
import { getHideDirectiveValidation } from '../directives/hideConnectorValidation';
import { LongDirectiveArguments } from '../directives/longDirectiveArguments';
import type { LayoutCoordinator } from '../layout/blockLayoutCoordinator';
import {
	cancelPendingProjectViewport,
	placeCurrentProjectViewport,
	rememberCurrentProjectViewport,
} from '../viewport/updateViewport';
import { applyEditPlan } from './applyEditPlan';
import { createEditorCodeBlock } from './blocks/createEditorCodeBlock';
import { refreshBlockSourceMetadata } from './blocks/refreshSourceMetadata';
import { createProjectId } from './createProjectId';
import { prepareEditPlan } from './editPlan';
import {
	generateEnvironmentSource,
	groupEnvironmentContributions,
	isGeneratedEnvironmentBlock,
} from './generatedEnvironment';
import type { ProjectMembership } from './membership';
import { collectChanges, type Mutation, setSource } from './mutation';
import { reconstructProject } from './reconstruction';
import { captureProjectSnapshot, snapshotFromProjectModel } from './snapshots';
import { walkProjectBlocks, walkProjectLevels } from './tree';

const generatedChange = { kind: 'generated' } as const satisfies ProjectChangeDetails;

/** Internal mutation service; replacing the project remains a core lifecycle operation. */
export interface ProjectTransactionService extends ProjectTransactions {
	load(project: ProjectObjectModel, projectId?: string): void;
}

/**
 * Own source mutation and settlement. Configuration is resolved from its providers;
 * synchronous environment contributions are collected before materializing generated source.
 * Layout and completion events consume the settled blocks, never command source derivation.
 */
export function createProjectTransactionService(
	store: StateManager<State>,
	events: EventDispatcher,
	membership: ProjectMembership,
	coordinator: LayoutCoordinator,
	getConfigSchemas: () => EditorConfigSchemaContributionRegistry,
	configProviders: ReadonlyMap<string, EditorConfigProvider>
): ProjectTransactionService & { refreshConfig: () => void; dispose: () => void } {
	const state = store.getState();
	const projectState = state.project;
	let longArguments = new LongDirectiveArguments();
	projectState.longDirectiveArguments = longArguments.values;
	let projectLoaded = false;
	let active = false;
	let configPending = false;
	let sourcePending = false;
	let environmentPending = false;
	const resolveProjectDirectives = createProjectDirectiveResolver(store);
	const onCompilerResultChanged = () => {
		if (state.compiler.result.inputRevision !== state.compilerInputRevision) return;
		const changedBlocks = [];
		for (const block of walkProjectBlocks(projectState.rootLevel)) {
			const hideAfterSourceLineIndex = getHideDirectiveValidation(block, state).hideAfterSourceLineIndex;
			if (block.hideAfterSourceLineIndex === hideAfterSourceLineIndex) continue;
			block.hideAfterSourceLineIndex = hideAfterSourceLineIndex;
			changedBlocks.push(block);
		}
		if (changedBlocks.length > 0) coordinator.refreshBlocks(changedBlocks);
		resolveProjectDirectives(getConfigSchemas(), configProviders, state);
	};
	store.subscribe('compiler.result', onCompilerResultChanged);

	const materializeEnvironment = (mutation: Mutation) => {
		if (!projectLoaded) return;
		const root = projectState.rootLevel;
		const contributions = groupEnvironmentContributions(state.envConstantContributions);
		const changedCollections = new Set<ProjectLevel>();
		const changedBlocks: EditorCodeBlock[] = [];
		for (const level of walkProjectLevels(root)) {
			const environment = level.blocks.find(isGeneratedEnvironmentBlock);
			const scoped = contributions.get(level.path) ?? [];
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
		// Settle config changes requested by config subscribers before notifying directive
		// consumers. Consumers may request another resolution (e.g. a provider's inputs changed).
		while (configPending) {
			let configChanged = false;
			do {
				configPending = false;
				const resolved = resolveProjectDirectives(getConfigSchemas(), configProviders);
				initialMode = resolved.initialMode;
				configChanged ||= resolved.configChanged;
			} while (configPending);
			const sourceChanged = sourcePending;
			sourcePending = false;
			if (sourceChanged || configChanged) events.dispatch('projectDirectivesChanged', { sourceChanged, configChanged });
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
				const followUp = settle(() => {});
				publish(followUp, generatedChange);
			}
			return { changed, insertedBlocks: mutation.insertedBlocks };
		} catch (error) {
			coordinator.clearPending();
			throw error;
		} finally {
			active = false;
			configPending = false;
			sourcePending = false;
			environmentPending = false;
		}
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
		sourcePending = true;
		coordinator.refreshBlocks(affected);
	};

	const apply = (
		plan: ProjectEditPlan,
		{ history = 'debounced' }: ProjectEditOptions = {},
		longArgumentUpdates?: ReadonlyMap<string, string>
	): ProjectEditResult => {
		if (active) throw new Error('Cannot start a project edit during another project edit');
		const prepared = prepareEditPlan(plan, membership);
		const { candidates, inserts, deletes } = prepared;
		if (!candidates.size && !inserts.length && !deletes.size) {
			return longArgumentUpdates?.size
				? finishMutation(mutation => updateLongArguments(mutation, longArgumentUpdates), { kind: 'longArgument' })
				: { changed: false, insertedBlocks: [] };
		}

		return finishMutation(
			mutation => {
				if (history === 'checkpoint') events.dispatch('beforeProjectEdit');
				const { editedBlocks, groupScopesChanged, viewChanged, nextProject } = applyEditPlan(
					store,
					prepared,
					mutation,
					membership,
					longArguments
				);
				configPending = true;
				sourcePending = true;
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
		const { updates, longArgumentUpdates } = planDirectiveArgumentEdits(edits, longArguments);
		return apply({ updates }, options, longArgumentUpdates).changed;
	};

	const install = (
		snapshot: EditorProjectSnapshot,
		replacement?: { id: string; arguments: LongDirectiveArguments }
	): void => {
		const kind = replacement === undefined ? 'restore' : 'replace';
		finishMutation(
			mutation => {
				if (replacement) {
					events.dispatch('projectWillReplace');
					longArguments = replacement.arguments;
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
				if (replacement) store.set('project.id', replacement.id);
				store.set('project.rootLevel', rootLevel);
				store.set('project.activeLevel', activeLevel);
				configPending = true;
				sourcePending = true;
				environmentPending = true;
				const initialMode = settlePending(mutation);
				if (kind === 'replace') store.set('editorMode', initialMode ?? 'view');
				mutation.placeProject = activeLevel;
			},
			{ kind }
		);
	};
	const load = (project: ProjectObjectModel, projectId = createProjectId()): void => {
		const { snapshot, longDirectiveArguments } = snapshotFromProjectModel(project);
		install(snapshot, { id: projectId, arguments: longDirectiveArguments });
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
	return {
		apply,
		load,
		capture,
		restore,
		setDirectiveArguments,
		refreshConfig,
		dispose: () => store.unsubscribe('compiler.result', onCompilerResultChanged),
	};
}
