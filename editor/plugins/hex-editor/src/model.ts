import type { GapFocusHandle, ParsedDirectiveRecord } from '@8f4e/editor-state-types';

export const DEFAULT_COLUMNS = 4;
export const DEFAULT_ROWS = 8;

export interface HexEditorState {
	focusTarget: GapFocusHandle;
	directive: ParsedDirectiveRecord;
	writable: boolean;
	columns: number;
	rows: number;
	fixedWidth: boolean;
	bytes: Uint8Array;
	selected: number;
	firstRow: number;
	pendingDigit?: number;
}

export function totalRows(editor: HexEditorState): number {
	return Math.ceil(editor.bytes.length / editor.columns);
}

export function maxFirstRow(editor: HexEditorState): number {
	return Math.max(0, totalRows(editor) - editor.rows);
}

export function selectByte(editor: HexEditorState, index: number): void {
	editor.selected = Math.max(0, Math.min(editor.bytes.length - 1, index));
	editor.pendingDigit = undefined;
	const row = Math.floor(editor.selected / editor.columns);
	if (row < editor.firstRow) editor.firstRow = row;
	else if (row >= editor.firstRow + editor.rows) editor.firstRow = row - editor.rows + 1;
	editor.firstRow = Math.min(editor.firstRow, maxFirstRow(editor));
}

export function scrollToRow(editor: HexEditorState, firstRow: number): void {
	editor.firstRow = Math.max(0, Math.min(maxFirstRow(editor), firstRow));
	const column = editor.selected % editor.columns;
	const selectedRow = Math.floor(editor.selected / editor.columns);
	const row = Math.max(editor.firstRow, Math.min(editor.firstRow + editor.rows - 1, selectedRow));
	if (row !== selectedRow) selectByte(editor, row * editor.columns + column);
}

export function formatHex(value: number, width: number): string {
	return value.toString(16).toUpperCase().padStart(width, '0');
}

export function getColumns(editor: HexEditorState) {
	const offsetWidth = Math.max(4, formatHex(Math.max(0, editor.bytes.length - 1), 0).length);
	const hex = offsetWidth + 2;
	const ascii = hex + editor.columns * 3 + 1;
	return { offsetWidth, hex, ascii, width: ascii + editor.columns + 3 };
}
