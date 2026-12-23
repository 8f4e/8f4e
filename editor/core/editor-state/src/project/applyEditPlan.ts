import type { EditorCodeBlock, ProjectLevel, ProjectSourceBlock, State } from '@8f4e/editor-state-types';
import { createChildProjectGroupPath } from '@8f4e/language-spec';
import type { StateManager } from '@8f4e/state-manager';
import type { LongDirectiveArguments } from '../directives/longDirectiveArguments';
import { cancelPendingProjectViewport, rememberCurrentProjectViewport } from '../viewport/updateViewport';
import { createEditorCodeBlock } from './blocks/createEditorCodeBlock';
import getCodeBlockNameFromSource from './blocks/getCodeBlockNameFromSource';
import {
	prepareProjectSourceMetadata,
	refreshBlockSourceMetadata,
	rememberEntry,
} from './blocks/refreshSourceMetadata';
import type { PreparedEditPlan } from './editPlan';
import { supportsExecutionEntry } from './entries/supportsExecutionEntry';
import { isEnvironmentSource } from './generatedEnvironment';
import type { ProjectMembership } from './membership';
import { type Mutation, rememberSource, setSource } from './mutation';
import { walkProjectBlocks } from './tree';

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

function createBlock(source: ProjectSourceBlock, project: ProjectLevel, state: State['project']): EditorCodeBlock {
	const code = [...source.code];
	const name = getCodeBlockNameFromSource(code);
	const overrides = {
		code,
		name,
		projectPath: project.path,
		creationIndex: state.nextCodeBlockCreationIndex++,
		entry: source.entry,
	};
	if (!source.childLevel) return createEditorCodeBlock(overrides);
	const child: ProjectLevel = {
		path: createChildProjectGroupPath(project.path, name),
		entries: [...source.childLevel.entries],
		blocks: [],
	};
	child.blocks = source.childLevel.blocks
		.filter(sourceBlock => !isEnvironmentSource(sourceBlock.code))
		.map(sourceBlock => createBlock(sourceBlock, child, state));
	return createEditorCodeBlock({ ...overrides, childLevel: child });
}

function applyUpdates(
	{ candidates }: PreparedEditPlan,
	mutation: Mutation,
	membership: ProjectMembership,
	longArguments: LongDirectiveArguments
) {
	const editedBlocks: EditorCodeBlock[] = [];
	for (const [block, update] of candidates) {
		if (update.code && setSource(mutation, block, update.code)) editedBlocks.push(block);
	}
	let groupScopesChanged = false;
	for (const block of editedBlocks) {
		const previousPath = block.childLevel?.path;
		refreshBlockSourceMetadata(block, longArguments.values);
		longArguments.reserveMissingReferences(block.parsedDirectives);
		if (block.childLevel && block.childLevel.path !== previousPath) groupScopesChanged = true;
	}
	for (const [block, update] of candidates) {
		// Requested entries apply to the final source type, not the type before the edit.
		if (update.entry !== undefined && supportsExecutionEntry(block)) {
			rememberSource(mutation, block);
			block.entry = update.entry;
		}
		rememberEntry(membership.getOwner(block)!, block);
	}
	return { editedBlocks, groupScopesChanged };
}

function applyDeletes(
	{ deletes }: PreparedEditPlan,
	mutation: Mutation,
	membership: ProjectMembership,
	currentProject: ProjectLevel,
	viewChanged: boolean
) {
	for (const block of deletes) {
		const owner = membership.getOwner(block)!;
		mutation.collections.add(owner);
		owner.blocks.splice(owner.blocks.indexOf(block), 1);
		// Publish clearing the current selection only once the whole edit is applied.
		if ((owner !== currentProject || viewChanged) && owner.selectedBlock === block) owner.selectedBlock = undefined;
	}
}

function applyInserts({ inserts }: PreparedEditPlan, mutation: Mutation, project: State['project']) {
	const insertedByLevel = new Map<ProjectLevel, EditorCodeBlock[]>();
	let groupScopesChanged = false;
	for (const { targetLevel, source } of inserts) {
		const block = createBlock(source, targetLevel, project);
		targetLevel.blocks.push(block);
		mutation.insertedBlocks.push(block);
		mutation.collections.add(targetLevel);
		if (block.childLevel) groupScopesChanged = true;
		const added = insertedByLevel.get(targetLevel) ?? [];
		added.push(block);
		insertedByLevel.set(targetLevel, added);
	}
	return { insertedByLevel, groupScopesChanged };
}

function prepareInsertedBlocks(
	insertedByLevel: Map<ProjectLevel, EditorCodeBlock[]>,
	longArguments: LongDirectiveArguments,
	{ vGrid, hGrid }: State['viewport']
) {
	for (const [level, blocks] of insertedByLevel) {
		prepareProjectSourceMetadata(level, blocks, longArguments.values);
		// A hidden project's usable positions are still derived from authored grid coordinates.
		for (const block of blocks.flatMap(block => [
			block,
			...(block.childLevel ? [...walkProjectBlocks(block.childLevel)] : []),
		])) {
			longArguments.reserveMissingReferences(block.parsedDirectives);
			block.x = block.gridX * vGrid;
			block.y = block.gridY * hGrid;
		}
	}
}

/** Apply an already prepared plan and return the source/layout work required for settlement. */
export function applyEditPlan(
	store: StateManager<State>,
	plan: PreparedEditPlan,
	mutation: Mutation,
	membership: ProjectMembership,
	longArguments: LongDirectiveArguments
) {
	const state = store.getState();
	const project = state.project;
	const currentProject = project.activeLevel;
	const nextProject = plan.deletes.size
		? survivingProject(project.rootLevel, currentProject, plan.deletes)!
		: currentProject;
	const viewChanged = nextProject !== currentProject;
	if (viewChanged) {
		rememberCurrentProjectViewport(state);
		cancelPendingProjectViewport(state);
	}
	const updates = applyUpdates(plan, mutation, membership, longArguments);
	applyDeletes(plan, mutation, membership, currentProject, viewChanged);
	const inserts = applyInserts(plan, mutation, project);
	if (mutation.collections.size > 0) membership.reset(project.rootLevel);
	prepareInsertedBlocks(inserts.insertedByLevel, longArguments, state.viewport);
	if (viewChanged) {
		store.set('project.activeLevel', nextProject);
		mutation.placeProject = nextProject;
	} else if (currentProject.selectedBlock && plan.deletes.has(currentProject.selectedBlock)) {
		store.set('project.activeLevel.selectedBlock', undefined);
	}
	return {
		editedBlocks: updates.editedBlocks,
		groupScopesChanged: plan.removedLevels.size > 0 || updates.groupScopesChanged || inserts.groupScopesChanged,
		viewChanged,
		nextProject,
	};
}
