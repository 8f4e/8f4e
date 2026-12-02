import type {
	EditorBlockSnapshot,
	EditorCodeBlock,
	EditorLevelSnapshot,
	EditorProjectSnapshot,
	EditorProjectState,
	ProjectLevel,
} from '@8f4e/editor-state-types';
import {
	createChildProjectGroupPath,
	type ProjectBlock,
	type ProjectGroupPath,
	type ProjectObjectModel,
	ROOT_PROJECT_GROUP_PATH,
} from '@8f4e/language-spec';
import { LongDirectiveArguments } from '../directives/longDirectiveArguments';
import compareCodeBlocksByPosition from './blocks/compareCodeBlocksByPosition';
import getCodeBlockNameFromSource from './blocks/getCodeBlockNameFromSource';
import { isEnvironmentSource, isGeneratedEnvironmentBlock } from './generatedEnvironment';

function captureBlock(block: EditorCodeBlock): EditorBlockSnapshot {
	return {
		creationIndex: block.creationIndex,
		code: [...block.code],
		entry: block.entry,
		gridX: block.gridX,
		gridY: block.gridY,
		childLevel: block.childLevel ? captureLevel(block.childLevel) : undefined,
	};
}

function captureLevel(level: ProjectLevel): EditorLevelSnapshot {
	return {
		path: level.path,
		entries: [...level.entries],
		blocks: level.blocks
			.filter(block => !isGeneratedEnvironmentBlock(block))
			.sort(compareCodeBlocksByPosition)
			.map(captureBlock),
	};
}

/** Capture authored source and retained draft facts independently of generated source and view state. */
export function captureProjectSnapshot(projectState: EditorProjectState): EditorProjectSnapshot {
	return {
		rootLevel: captureLevel(projectState.rootLevel),
		nextCodeBlockCreationIndex: projectState.nextCodeBlockCreationIndex,
	};
}

/** Compare authored snapshots; allocation alone does not change the project source. */
export function sameProjectSnapshot(a: EditorProjectSnapshot, b: EditorProjectSnapshot): boolean {
	return JSON.stringify(a.rootLevel) === JSON.stringify(b.rootLevel);
}

function authoredNonExecutionBlocks(level: ProjectObjectModel): ProjectBlock[] {
	return [
		...level.functions,
		...level.constants.filter(block => !isEnvironmentSource(block.code)),
		...level.includes,
		...level.notes,
		...level.unknown,
	];
}

/** Prepare incoming project source and its argument bucket, discarding env blocks in every scope. */
export function snapshotFromProjectModel(project: ProjectObjectModel): {
	snapshot: EditorProjectSnapshot;
	longDirectiveArguments: ReadonlyMap<string, string>;
} {
	const longArguments = new LongDirectiveArguments();
	const reserveLevel = (level: ProjectObjectModel): void => {
		for (const block of [...authoredNonExecutionBlocks(level), ...level.execution]) {
			longArguments.reserveMissingReferences(block.code);
		}
		for (const block of level.execution) if (block.type === 'group') reserveLevel(block);
	};
	reserveLevel(project);
	let nextCodeBlockCreationIndex = 0;
	const createBlock = (block: ProjectBlock): EditorBlockSnapshot => {
		nextCodeBlockCreationIndex = Math.max(nextCodeBlockCreationIndex, block.id + 1);
		return {
			creationIndex: block.id,
			code: longArguments.compact([...block.code]),
			gridX: 0,
			gridY: 0,
		};
	};
	const createLevel = (level: ProjectObjectModel, path: ProjectGroupPath): EditorLevelSnapshot => {
		const execution: EditorBlockSnapshot[] = level.execution.map(block => ({
			...createBlock(block),
			entry: block.entry,
			childLevel:
				block.type === 'group'
					? createLevel(block, createChildProjectGroupPath(path, getCodeBlockNameFromSource(block.code)))
					: undefined,
		}));
		return {
			path,
			entries: [...level.entries],
			blocks: [...authoredNonExecutionBlocks(level).map(createBlock), ...execution],
		};
	};
	const rootLevel = createLevel(project, ROOT_PROJECT_GROUP_PATH);
	return { snapshot: { rootLevel, nextCodeBlockCreationIndex }, longDirectiveArguments: longArguments.values };
}
