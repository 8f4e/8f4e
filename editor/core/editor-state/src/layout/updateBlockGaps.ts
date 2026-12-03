import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import type { LayoutGapRequest } from './layoutContributionRegistry';

export default function updateBlockGaps(block: EditorCodeBlock, spaces: readonly LayoutGapRequest[]): void {
	const visible = spaces.flatMap(space => {
		const displayRow = block.displayModel.sourceLineIndexToDisplayRow[space.sourceLineIndex];
		return displayRow === undefined ? [] : [{ ...space, displayRow }];
	});
	visible.sort((left, right) => left.displayRow - right.displayRow || left.order - right.order);
	let precedingRows = 0;
	block.gaps = visible.map(({ order: _order, ...gap }) => {
		const startGridRow = gap.displayRow + 1 + precedingRows;
		precedingRows += gap.heightInRows;
		return { ...gap, startGridRow };
	});
}
