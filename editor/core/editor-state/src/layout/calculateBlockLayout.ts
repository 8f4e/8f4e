import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import buildDisplayModel from './buildDisplayModel';
import getCodeBlockGridWidth from './getCodeBlockGridWidth';
import type { BlockLayoutRequests } from './layoutContributionRegistry';
import updateBlockGaps from './updateBlockGaps';
import { updateCursorY } from './updateCursorY';

/** Update block display geometry from the current source facts and selection. */
export function calculateBlockLayout(block: EditorCodeBlock, state: State, contribution: BlockLayoutRequests): void {
	const displayModel = buildDisplayModel(block.code, {
		hideAfterSourceLineIndex: block.hideAfterSourceLineIndex,
		isExpandedForEditing: block === state.project.activeLevel.selectedBlock,
	});
	block.displayModel = displayModel;
	block.lineNumberColumnWidth = block.code.length.toString().length;
	updateBlockGaps(block, contribution.verticalSpaceAfterSourceLine);
	const { vGrid, hGrid } = state.viewport;
	block.width = getCodeBlockGridWidth(block.code, block.tabStopsByLine, contribution.minGridWidth) * vGrid;
	const gapRows = block.gaps.reduce((total, gap) => total + gap.heightInRows, 0);
	block.height = (displayModel.lines.length + gapRows) * hGrid;
	block.x = block.gridX * vGrid;
	block.y = block.gridY * hGrid;
	updateCursorY(block, hGrid);
}
