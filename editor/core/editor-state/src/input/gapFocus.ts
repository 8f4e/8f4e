import type {
	CodeBlockGapFocus,
	EditorCodeBlock,
	EventDispatcher,
	FocusedGapKeyDownEvent,
	GapFocusHandle,
	InternalPointerEvent,
	LayoutGap,
	SourceCaret,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { createSourceCaret, type SourceCaretStore, setSourceCaret } from '../layout/sourceCaret';
import { getRawIndexForVisualColumn, getVisualColumnForRawIndex } from '../layout/text-geometry/tabLayout';

type VerticalDirection = 'up' | 'down';
type GapKeyInput = Pick<FocusedGapKeyDownEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;

export function getFocusedGap(block: EditorCodeBlock) {
	const focus = block.focus;
	return focus.kind === 'gap' ? block.gaps.find(gap => gap.focusTarget === focus.focusTarget) : undefined;
}

function getFocusVisualColumn(block: EditorCodeBlock): number {
	const focus = block.focus;
	return focus.kind === 'gap'
		? focus.visualColumn
		: getVisualColumnForRawIndex(block.code[focus.row] ?? '', focus.col, block.tabStopsByLine[focus.row] ?? []);
}

/** Replace source focus with a widget handle; no source caret remains while the gap owns focus. */
export function claimGapFocus(store: SourceCaretStore, block: EditorCodeBlock, focusTarget: GapFocusHandle): void {
	const state = store.getState();
	const selected = state.project.activeLevel.selectedBlock;
	if (selected === block && block.focus.kind === 'gap' && block.focus.focusTarget === focusTarget) return;
	const visualColumn = getFocusVisualColumn(selected ?? block);
	const gap = block.gaps.find(gap => gap.focusTarget === focusTarget)!;
	const focus: CodeBlockGapFocus = { kind: 'gap', focusTarget, visualColumn, sourceLineIndex: gap.sourceLineIndex };
	if (selected === block) {
		store.set('project.activeLevel.selectedBlock.focus', focus);
	} else {
		block.focus = focus;
		store.set('project.activeLevel.selectedBlock', block);
	}
}

function getSourcePositionAfterGap(block: EditorCodeBlock, focus: CodeBlockGapFocus, direction?: VerticalDirection) {
	const gap = getFocusedGap(block);
	const sourceRow =
		gap && direction === 'down'
			? (block.displayModel.lines[gap.displayRow + 1]?.sourceLineIndex ?? gap.sourceLineIndex)
			: (gap?.sourceLineIndex ?? focus.sourceLineIndex);
	const row = Math.max(0, Math.min(sourceRow, block.code.length - 1));
	const col = getRawIndexForVisualColumn(block.code[row] ?? '', focus.visualColumn, block.tabStopsByLine[row] ?? []);
	return { row, col };
}

/** Return the selected block to source focus without navigating to another widget. */
export function restoreSourceFocus(
	store: SourceCaretStore,
	block: EditorCodeBlock,
	direction?: VerticalDirection
): SourceCaret {
	if (block.focus.kind === 'source') return block.focus;
	const { row, col } = getSourcePositionAfterGap(block, block.focus, direction);
	return setSourceCaret(store, row, col);
}

function claimGapOnDisplayRow(
	store: SourceCaretStore,
	block: EditorCodeBlock,
	gapRow: number,
	direction: VerticalDirection,
	current?: LayoutGap
): boolean {
	const sameRow = block.gaps.filter(gap => gap.focusTarget !== undefined && gap.displayRow === gapRow);
	const next = current
		? sameRow[sameRow.indexOf(current) + (direction === 'down' ? 1 : -1)]
		: direction === 'down'
			? sameRow[0]
			: sameRow.at(-1);
	if (next?.focusTarget === undefined) return false;
	claimGapFocus(store, block, next.focusTarget);
	return true;
}

/** Attempts to enter a focusable gap from an adjacent source caret. */
export function tryEnterGapFocus(
	store: SourceCaretStore,
	block: EditorCodeBlock,
	direction: VerticalDirection
): boolean {
	const focus = block.focus;
	if (focus.kind !== 'source') return false;
	const caretRow = block.displayModel.sourceLineIndexToDisplayRow[focus.row] ?? focus.row;
	return claimGapOnDisplayRow(store, block, direction === 'down' ? caretRow : caretRow - 1, direction);
}

/** Routes normalized keyboard input to the focused widget, if any. */
export function dispatchFocusedGapKeyDown(
	store: SourceCaretStore,
	events: EventDispatcher,
	input: GapKeyInput
): boolean {
	const state = store.getState();
	const block = state.project.activeLevel.selectedBlock;
	if (block?.focus.kind !== 'gap') return false;
	const focus = block.focus;
	events.dispatch('focusedGapKeyDown', {
		...input,
		codeBlock: block,
		focusTarget: focus.focusTarget,
		leaveFocus: direction => {
			if (state.project.activeLevel.selectedBlock !== block || block.focus !== focus) return;
			const current = direction && getFocusedGap(block);
			if (direction && current && claimGapOnDisplayRow(store, block, current.displayRow, direction, current)) return;
			restoreSourceFocus(store, block, direction);
		},
	});
	return true;
}

/** Dismiss widget focus after pointer controls have had a chance to claim it. */
export function dismissGapFocusOutsidePointer(store: SourceCaretStore, { x, y }: InternalPointerEvent): void {
	const state = store.getState();
	const block = state.project.activeLevel.selectedBlock;
	if (block?.focus.kind !== 'gap') return;
	const gap = getFocusedGap(block);
	if (gap) {
		const relativeX = x + state.viewport.x - block.x;
		const relativeY = y + state.viewport.y - block.y;
		const top = gap.startGridRow * state.viewport.hGrid;
		if (
			relativeX >= 0 &&
			relativeX < block.width &&
			relativeY >= top &&
			relativeY < top + gap.heightInRows * state.viewport.hGrid
		)
			return;
	}
	restoreSourceFocus(store, block);
}

/** Keep transient gap focus tied to the selected block and its current settled layout. */
export function registerGapFocus(store: StateManager<State>, events: EventDispatcher): () => void {
	const state = store.getState();
	let previousSelection = state.project.activeLevel.selectedBlock;
	const clear = () => {
		const block = state.project.activeLevel.selectedBlock;
		if (block) restoreSourceFocus(store, block);
	};
	const onSelectionChanged = () => {
		const selected = state.project.activeLevel.selectedBlock;
		if (previousSelection !== selected && previousSelection?.focus.kind === 'gap') {
			const { row, col } = getSourcePositionAfterGap(previousSelection, previousSelection.focus);
			previousSelection.focus = createSourceCaret(previousSelection, row, col, state.viewport.hGrid);
		}
		previousSelection = selected;
	};
	const reconcile = () => {
		const block = state.project.activeLevel.selectedBlock;
		if (block?.focus.kind !== 'gap') return;
		const gap = getFocusedGap(block);
		if (!gap) restoreSourceFocus(store, block);
		else block.focus.sourceLineIndex = gap.sourceLineIndex;
	};
	store.subscribe('project.activeLevel.selectedBlock', onSelectionChanged);
	store.subscribe('editorMode', clear);
	events.on('projectWillReplace', clear);
	events.on('codeBlockLayoutsChanged', reconcile);
	return () => {
		store.unsubscribe('project.activeLevel.selectedBlock', onSelectionChanged);
		store.unsubscribe('editorMode', clear);
		events.off('projectWillReplace', clear);
		events.off('codeBlockLayoutsChanged', reconcile);
	};
}
