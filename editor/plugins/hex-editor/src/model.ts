import type { GapFocusHandle, ParsedDirectiveRecord } from '@8f4e/editor-state-types';

export const DEFAULT_COLUMNS = 4;
export const DEFAULT_ROWS = 8;

export type HexSource =
	| { kind: 'config'; bytes: Uint8Array; writable: boolean }
	| { kind: 'memory'; byteAddress: number; byteLength: number };

export interface HexEditorState {
	focusTarget: GapFocusHandle;
	directive: ParsedDirectiveRecord;
	columns: number;
	rows: number;
	source: HexSource;
	selected: number;
	firstRow: number;
	pendingDigit?: number;
}

export function getByteLength(source: HexSource): number {
	return source.kind === 'config' ? source.bytes.length : source.byteLength;
}

export function totalRows(editor: HexEditorState): number {
	return Math.ceil(getByteLength(editor.source) / editor.columns);
}

export function maxFirstRow(editor: HexEditorState): number {
	return Math.max(0, totalRows(editor) - editor.rows);
}

export function selectByte(editor: HexEditorState, index: number): void {
	editor.selected = Math.max(0, Math.min(getByteLength(editor.source) - 1, index));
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
	const offsetWidth = Math.max(4, formatHex(Math.max(0, getByteLength(editor.source) - 1), 0).length);
	const hex = offsetWidth + 2;
	const ascii = hex + editor.columns * 3 + 1;
	return { offsetWidth, hex, ascii, width: ascii + editor.columns + 3 };
}
