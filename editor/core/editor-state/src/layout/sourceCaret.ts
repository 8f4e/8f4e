import type { EditorCodeBlock, SourceCaret, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import displayRowToGridRow from './text-geometry/displayRowToGridRow';

export type SourceCaretStore = Pick<StateManager<State>, 'getState' | 'set'>;

function getCaretY(block: EditorCodeBlock, row: number, hGrid: number): number {
	const displayRow = block.displayModel.sourceLineIndexToDisplayRow[row] ?? row;
	return displayRowToGridRow(displayRow, block.gaps) * hGrid;
}

export function createSourceCaret(block: EditorCodeBlock, row: number, col: number, hGrid: number): SourceCaret {
	return { kind: 'source', row, col, y: getCaretY(block, row, hGrid) };
}

/** Publishes a complete caret for the selected block from a bounded source position. */
export function setSourceCaret(store: SourceCaretStore, row: number, col: number): SourceCaret {
	const { project, viewport } = store.getState();
	const focus = createSourceCaret(project.activeLevel.selectedBlock!, row, col, viewport.hGrid);
	store.set('project.activeLevel.selectedBlock.focus', focus);
	return focus;
}

/** Refreshes the caret's pixel position when the block's layout changes. */
export function updateCursorY(block: EditorCodeBlock, hGrid: number): void {
	if (block.focus.kind === 'source') block.focus.y = getCaretY(block, block.focus.row, hGrid);
}
