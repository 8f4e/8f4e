import type { EditorPluginContext } from '@8f4e/editor-core';
import {
	applyCodeBlockSourceEdits,
	clampSourcePosition,
	dispatchFocusedGapKeyDown,
	setSourceCaret,
	tryEnterGapFocus,
} from '@8f4e/editor-state';
import type { Direction, EditorCodeBlock } from '@8f4e/editor-state-types';
import deleteBackward from './deleteBackward';
import insertNewLine from './insertNewLine';
import insertText from './insertText';
import { moveCaret } from './moveCaret';

export { default as createCaretPresentation } from './drawCaret';

const directions: Record<string, Direction> = {
	ArrowLeft: 'left',
	ArrowRight: 'right',
	ArrowUp: 'up',
	ArrowDown: 'down',
};

function applyTextEdit(
	store: EditorPluginContext['store'],
	block: EditorCodeBlock,
	edit: ReturnType<typeof insertText>
) {
	applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: edit.code }]);
	if (store.getState().project.activeLevel.selectedBlock !== block) return;
	const [row, col] = clampSourcePosition(block.code, edit.row, edit.col);
	setSourceCaret(store, row, col);
}

export function handleKeydown(event: KeyboardEvent, { store, events }: EditorPluginContext): void {
	const state = store.getState();
	if (event.defaultPrevented || state.editorMode !== 'edit') return;
	const { key, metaKey, ctrlKey } = event;
	const block = state.project.activeLevel.selectedBlock;
	const direction = directions[key];
	if (
		dispatchFocusedGapKeyDown(store, events, { key, metaKey, ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey })
	) {
		event.preventDefault();
		return;
	}
	if (metaKey || ctrlKey) {
		const lowerKey = key.toLowerCase();
		if (lowerKey === 'z' || lowerKey === 'y') {
			event.preventDefault();
			events.dispatch(lowerKey === 'z' && !event.shiftKey ? 'undo' : 'redo');
		}
		return;
	}
	if (block?.focus.kind !== 'source') return;
	const caret = block.focus;
	if (direction) {
		event.preventDefault();
		if ((direction === 'up' || direction === 'down') && tryEnterGapFocus(store, block, direction)) return;
		const [row, col] = moveCaret(block.code, block.tabStopsByLine, caret.row, caret.col, direction);
		setSourceCaret(store, row, col);
		return;
	}
	if (block.readOnly) return;
	let edit: ReturnType<typeof insertText>;
	if (key === 'Backspace') edit = deleteBackward(block.code, caret.row, caret.col);
	else if (key === 'Enter') edit = insertNewLine(block.code, caret.row, caret.col);
	else if (key === 'Tab' || (key.length === 1 && !event.altKey)) {
		edit = insertText(block.code, caret.row, caret.col, key === 'Tab' ? '\t' : key);
	} else return;
	event.preventDefault();
	applyTextEdit(store, block, edit);
}

export function handlePaste(event: ClipboardEvent, { store }: EditorPluginContext): void {
	const state = store.getState();
	if (event.defaultPrevented || state.editorMode !== 'edit') return;
	const block = state.project.activeLevel.selectedBlock;
	if (block?.focus.kind === 'gap') {
		event.preventDefault();
		return;
	}
	if (block?.focus.kind !== 'source' || block.readOnly) return;
	const text = event.clipboardData!.getData('text/plain');
	if (text.length === 0) return;
	event.preventDefault();
	const edit = insertText(block.code, block.focus.row, block.focus.col, text);
	applyTextEdit(store, block, edit);
}
