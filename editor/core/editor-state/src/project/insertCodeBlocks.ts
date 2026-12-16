import type {
	EditorCodeBlock,
	ProjectEditOptions,
	ProjectSourceBlock,
	ProjectTransactions,
	State,
} from '@8f4e/editor-state-types';
import { documentBlockInstructionByType } from '@8f4e/language-spec';
import type { StateManager } from '@8f4e/state-manager';
import upsertPositionDirective from '../directives/block/upsertPositionDirective';
import getCodeBlockTypeFromSource from './blocks/getCodeBlockTypeFromSource';
import findEntryNameAtPosition from './entries/findEntryNameAtPosition';
import type { SerializedCodeBlock } from './serialization/codeBlockSerialization';

function placeSourceBlock(
	sourceBlock: SerializedCodeBlock,
	anchorGridX: number,
	anchorGridY: number
): ProjectSourceBlock {
	return {
		code: upsertPositionDirective(
			sourceBlock.code,
			anchorGridX + sourceBlock.gridCoordinates.x,
			anchorGridY + sourceBlock.gridCoordinates.y
		),
		entry: sourceBlock.entry,
		childLevel: sourceBlock.childLevel && {
			entries: sourceBlock.childLevel.entries,
			blocks: sourceBlock.childLevel.blocks.map(child => placeSourceBlock(child, 0, 0)),
		},
	};
}

function getUniqueEntryName(usedEntries: Set<string | undefined>): string {
	let entryName = 'entry';
	for (let suffix = 2; usedEntries.has(entryName); suffix++) entryName = `entry${suffix}`;
	return entryName;
}

function assignMissingModuleEntries(
	blocks: readonly SerializedCodeBlock[],
	state: State,
	x: number,
	y: number
): SerializedCodeBlock[] {
	const moduleType = documentBlockInstructionByType.module.type;
	const usedEntries = new Set(
		state.project.activeLevel.blocks.filter(block => block.blockType === moduleType).map(block => block.entry)
	);

	return blocks.map(block => {
		if (getCodeBlockTypeFromSource(block.code) !== moduleType) return block;
		if (block.entry !== undefined) {
			usedEntries.add(block.entry);
			return block;
		}

		const entry =
			findEntryNameAtPosition(
				state.project.entryBounds,
				state.viewport.x + x + block.gridCoordinates.x * state.viewport.vGrid,
				state.viewport.y + y + block.gridCoordinates.y * state.viewport.hGrid
			) ?? getUniqueEntryName(usedEntries);
		usedEntries.add(entry);
		return { ...block, entry };
	});
}

/**
 * Insert a source batch at a viewport pixel position, requiring an installed grid.
 * Returns only the created blocks.
 */
export function insertCodeBlocks(
	store: Pick<StateManager<State>, 'getState'> & { projectTransactions: ProjectTransactions },
	{
		x,
		y,
		blocks,
	}: {
		x: number;
		y: number;
		blocks: readonly SerializedCodeBlock[];
	},
	options?: ProjectEditOptions
): EditorCodeBlock[] {
	const state = store.getState();

	const { vGrid, hGrid } = state.viewport;
	if (state.editorMode !== 'edit' || vGrid <= 0 || hGrid <= 0) {
		return [];
	}
	const targetLevel = state.project.activeLevel;

	// Place the source batch relative to the requested viewport position.
	const anchorGridX = Math.round((state.viewport.x + x) / vGrid);
	const anchorGridY = Math.round((state.viewport.y + y) / hGrid);

	return store.projectTransactions.apply(
		{
			inserts: assignMissingModuleEntries(blocks, state, x, y).map(sourceBlock => ({
				targetLevel,
				source: placeSourceBlock(sourceBlock, anchorGridX, anchorGridY),
			})),
		},
		options
	).insertedBlocks;
}
