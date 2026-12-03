import type {
	CodeBlockGapFocus,
	EditorCodeBlock,
	EventDispatcher,
	GapFocusHandle,
	InternalPointerEvent,
	SourceCaret,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { getRawIndexForVisualColumn, getVisualColumnForRawIndex } from '../layout/text-geometry/tabLayout';
import { updateCursorY } from '../layout/updateCursorY';

type FocusStore = Pick<StateManager<State>, 'getState' | 'set'>;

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
export function claimGapFocus(store: FocusStore, block: EditorCodeBlock, focusTarget: GapFocusHandle): void {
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

function restoreSourceCaret(block: EditorCodeBlock, direction?: 'up' | 'down'): SourceCaret {
	const focus = block.focus;
	if (focus.kind === 'source') return focus;
	const gap = getFocusedGap(block);
	const sourceRow =
		gap && direction === 'down'
			? (block.displayModel.lines[gap.displayRow + 1]?.sourceLineIndex ?? gap.sourceLineIndex)
			: (gap?.sourceLineIndex ?? focus.sourceLineIndex);
	const row = Math.max(0, Math.min(sourceRow, block.code.length - 1));
	const col = getRawIndexForVisualColumn(block.code[row] ?? '', focus.visualColumn, block.tabStopsByLine[row] ?? []);
	return { kind: 'source', row, col, y: 0 };
}

/** Recreate the selected block's source caret next to its gap, restoring the saved visual column. */
export function releaseGapFocus(store: FocusStore, direction?: 'up' | 'down'): void {
	const block = store.getState().project.activeLevel.selectedBlock;
	if (block?.focus.kind === 'gap')
		store.set('project.activeLevel.selectedBlock.focus', restoreSourceCaret(block, direction));
}

/** Dismiss widget focus after pointer controls have had a chance to claim it. */
export function dismissGapFocusOutsidePointer(store: FocusStore, { x, y }: InternalPointerEvent): void {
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
	releaseGapFocus(store);
}

/** Keep transient gap focus tied to the selected block and its current settled layout. */
export function registerGapFocus(store: StateManager<State>, events: EventDispatcher): () => void {
	const state = store.getState();
	let previousSelection = state.project.activeLevel.selectedBlock;
	const clear = () => releaseGapFocus(store);
	const onSelectionChanged = () => {
		const selected = state.project.activeLevel.selectedBlock;
		if (previousSelection !== selected && previousSelection?.focus.kind === 'gap') {
			previousSelection.focus = restoreSourceCaret(previousSelection);
			updateCursorY(previousSelection, state.viewport.hGrid);
		}
		previousSelection = selected;
	};
	const reconcile = () => {
		const block = state.project.activeLevel.selectedBlock;
		if (block?.focus.kind !== 'gap') return;
		const gap = getFocusedGap(block);
		if (!gap) clear();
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
