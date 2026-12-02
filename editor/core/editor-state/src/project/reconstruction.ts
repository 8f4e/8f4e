import type {
	EditorCodeBlock,
	EditorLevelSnapshot,
	EditorProjectSnapshot,
	EditorProjectState,
	ProjectLevel,
	Viewport,
} from '@8f4e/editor-state-types';
import type { LongDirectiveArguments } from '../directives/longDirectiveArguments';
import { createEditorCodeBlock } from './blocks/createEditorCodeBlock';
import getCodeBlockNameFromSource from './blocks/getCodeBlockNameFromSource';
import { prepareProjectSourceMetadata } from './blocks/refreshSourceMetadata';
import { isGeneratedEnvironmentBlock } from './generatedEnvironment';
import { walkProjectLevels } from './tree';

/** Rebuild editor source and reconcile remembered views without taking source facts from the outgoing view. */
export function reconstructProject(
	snapshot: EditorProjectSnapshot,
	viewport: Pick<Viewport, 'vGrid' | 'hGrid'>,
	longArguments: LongDirectiveArguments,
	previous?: EditorProjectState
) {
	let activeLevel: ProjectLevel | undefined;
	const createProjectLevel = (level: EditorLevelSnapshot, previousLevel?: ProjectLevel): ProjectLevel => {
		// IDs are stable within a project's own block collection. Follow owning
		// blocks rather than names, which may change or be duplicated while editing.
		const previousBlocks = new Map(previousLevel?.blocks.map(block => [block.creationIndex, block]));
		let selectedBlock: EditorCodeBlock | undefined;
		const blocks = level.blocks.map(block => {
			const previousBlock = previousBlocks.get(block.creationIndex);
			const code = longArguments.compact([...block.code]);
			const editorBlock = createEditorCodeBlock({
				code,
				name: getCodeBlockNameFromSource(code),
				projectPath: level.path,
				creationIndex: block.creationIndex,
				entry: block.entry,
				gridX: block.gridX,
				gridY: block.gridY,
				childLevel: block.childLevel ? createProjectLevel(block.childLevel, previousBlock?.childLevel) : undefined,
			});
			if (previousBlock && previousBlock === previousLevel?.selectedBlock) selectedBlock = editorBlock;
			return editorBlock;
		});
		const environment = previousLevel?.blocks.find(isGeneratedEnvironmentBlock);
		if (environment) {
			// Generated source is not authored history. Retain the live block with its owning group.
			environment.projectPath = level.path;
			blocks.unshift(environment);
			if (environment === previousLevel?.selectedBlock) selectedBlock = environment;
		}
		const project: ProjectLevel = {
			path: level.path,
			entries: [...level.entries],
			blocks,
			viewport: previousLevel?.viewport,
			selectedBlock,
		};
		if (previousLevel && previousLevel === previous?.activeLevel) activeLevel = project;
		return project;
	};
	const rootLevel = createProjectLevel(snapshot.rootLevel, previous?.rootLevel);
	prepareProjectSourceMetadata(rootLevel, rootLevel.blocks, longArguments.values);
	for (const level of walkProjectLevels(rootLevel)) {
		for (const block of level.blocks) {
			block.x = block.gridX * viewport.vGrid;
			block.y = block.gridY * viewport.hGrid;
		}
	}
	const nextCodeBlockCreationIndex = Math.max(
		snapshot.nextCodeBlockCreationIndex,
		previous?.nextCodeBlockCreationIndex ?? 0
	);
	return { rootLevel, activeLevel: activeLevel ?? rootLevel, nextCodeBlockCreationIndex };
}
