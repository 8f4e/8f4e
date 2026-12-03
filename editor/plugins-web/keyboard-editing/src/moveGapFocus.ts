import type { EditorPluginContext } from '@8f4e/editor-core';
import { claimGapFocus, getFocusedGap, releaseGapFocus } from '@8f4e/editor-state';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';

/** Visit focusable gaps in their settled display order. Ordinary gaps remain invisible to caret navigation. */
export function moveGapFocus(
	store: EditorPluginContext['store'],
	block: EditorCodeBlock,
	direction: 'up' | 'down'
): boolean {
	const focus = block.focus;
	const current = getFocusedGap(block);
	const caretRow =
		focus.kind === 'source' ? (block.displayModel.sourceLineIndexToDisplayRow[focus.row] ?? focus.row) : undefined;
	const gapRow =
		current?.displayRow ?? (caretRow === undefined ? undefined : direction === 'down' ? caretRow : caretRow - 1);
	const sameRow = block.gaps.filter(gap => gap.focusTarget !== undefined && gap.displayRow === gapRow);
	const next = current
		? sameRow[sameRow.indexOf(current) + (direction === 'down' ? 1 : -1)]
		: direction === 'down'
			? sameRow[0]
			: sameRow.at(-1);
	if (next) {
		claimGapFocus(store, block, next.focusTarget!);
		return true;
	}
	if (focus.kind === 'source') return false;
	releaseGapFocus(store, direction);
	return true;
}
