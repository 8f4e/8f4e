import type { EditorPluginContext } from '@8f4e/editor-core';
import { getRawIndexForVisualColumn, getVisualColumnForRawIndex } from '@8f4e/editor-state';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';

/** Visit focusable gaps in their settled display order. Ordinary gaps remain invisible to caret navigation. */
export function moveGapFocus(
	store: EditorPluginContext['store'],
	block: EditorCodeBlock,
	direction: 'up' | 'down'
): boolean {
	const state = store.getState();
	const focused = state.focusedGap;
	const gaps = block.gaps.filter(gap => gap.focusTarget !== undefined);
	const current = focused === undefined ? undefined : gaps.find(gap => gap.focusTarget === focused);
	const caretRow = block.displayModel.sourceLineIndexToDisplayRow[block.cursor.row] ?? block.cursor.row;
	const gapRow = current?.displayRow ?? (direction === 'down' ? caretRow : caretRow - 1);
	const sameRow = gaps.filter(gap => gap.displayRow === gapRow);
	const next = current
		? sameRow[sameRow.indexOf(current) + (direction === 'down' ? 1 : -1)]
		: direction === 'down'
			? sameRow[0]
			: sameRow.at(-1);
	if (next) {
		store.set('focusedGap', next.focusTarget);
		return true;
	}
	if (!current) return false;

	const row = (block.displayModel.lines[gapRow + (direction === 'down' ? 1 : 0)] ?? block.displayModel.lines[gapRow])
		.sourceLineIndex;
	const visualCol = getVisualColumnForRawIndex(
		block.code[block.cursor.row],
		block.cursor.col,
		block.tabStopsByLine[block.cursor.row]
	);
	const col = getRawIndexForVisualColumn(block.code[row], visualCol, block.tabStopsByLine[row]);
	store.set('focusedGap', undefined);
	store.set('project.activeLevel.selectedBlock.cursor', { ...block.cursor, row, col });
	return true;
}
