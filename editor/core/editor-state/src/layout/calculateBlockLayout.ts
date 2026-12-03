import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import { CODE_BLOCK_MIN_GRID_WIDTH } from './blockSizeDefaults';
import buildDisplayModel from './buildDisplayModel';
import { getSourceGridWidth } from './getCodeBlockGridWidth';
import type { BlockLayoutRequests } from './layoutContributionRegistry';
import updateBlockGaps from './updateBlockGaps';
import { updateCursorY } from './updateCursorY';

/** Prepare the source and selection dependent geometry once per layout flush. */
export function prepareBlockLayout(block: EditorCodeBlock, state: State): number {
	block.displayModel = buildDisplayModel(block.code, {
		hideAfterSourceLineIndex: block.hideAfterSourceLineIndex,
		isExpandedForEditing: block === state.project.activeLevel.selectedBlock,
	});
	block.lineNumberColumnWidth = block.code.length.toString().length;
	return getSourceGridWidth(block.code, block.tabStopsByLine);
}

/** Apply current contributions to the prepared block geometry. */
export function calculateBlockLayout(
	block: EditorCodeBlock,
	state: State,
	contribution: BlockLayoutRequests,
	sourceGridWidth: number
): void {
	updateBlockGaps(block, contribution.gaps);
	const { vGrid, hGrid } = state.viewport;
	block.width = Math.max(sourceGridWidth, contribution.minGridWidth ?? CODE_BLOCK_MIN_GRID_WIDTH) * vGrid;
	const gapRows = block.gaps.reduce((total, gap) => total + gap.heightInRows, 0);
	block.height = (block.displayModel.lines.length + gapRows) * hGrid;
	block.x = block.gridX * vGrid;
	block.y = block.gridY * hGrid;
	updateCursorY(block, hGrid);
}
