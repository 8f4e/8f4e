import type { GapFocusHandle, ParsedDirectiveRecord } from '@8f4e/editor-state-types';

export const COLUMNS = 4;
export const ROWS = 8;

export interface HexEditorState {
	focusTarget: GapFocusHandle;
	directive: ParsedDirectiveRecord;
	writable: boolean;
	sourceValue: string | Uint8Array;
	bytes: Uint8Array;
	selected: number;
	firstRow: number;
	pendingDigit?: number;
}

export function decodeBytes(encoded: string): Uint8Array | undefined {
	try {
		const decoded = atob(encoded);
		const bytes = new Uint8Array(decoded.length);
		for (let index = 0; index < bytes.length; index++) bytes[index] = decoded.charCodeAt(index);
		return bytes;
	} catch {
		return undefined;
	}
}

export function encodeBytes(bytes: Uint8Array): string {
	const parts: string[] = [];
	for (let offset = 0; offset < bytes.length; offset += 8192) {
		parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
	}
	return btoa(parts.join(''));
}

export function totalRows(editor: HexEditorState): number {
	return Math.ceil(editor.bytes.length / COLUMNS);
}

export function maxFirstRow(editor: HexEditorState): number {
	return Math.max(0, totalRows(editor) - ROWS);
}

export function selectByte(editor: HexEditorState, index: number): void {
	editor.selected = Math.max(0, Math.min(editor.bytes.length - 1, index));
	editor.pendingDigit = undefined;
	const row = Math.floor(editor.selected / COLUMNS);
	if (row < editor.firstRow) editor.firstRow = row;
	else if (row >= editor.firstRow + ROWS) editor.firstRow = row - ROWS + 1;
	editor.firstRow = Math.min(editor.firstRow, maxFirstRow(editor));
}

export function scrollToRow(editor: HexEditorState, firstRow: number): void {
	editor.firstRow = Math.max(0, Math.min(maxFirstRow(editor), firstRow));
	const column = editor.selected % COLUMNS;
	const selectedRow = Math.floor(editor.selected / COLUMNS);
	const row = Math.max(editor.firstRow, Math.min(editor.firstRow + ROWS - 1, selectedRow));
	if (row !== selectedRow) selectByte(editor, row * COLUMNS + column);
}

export function formatHex(value: number, width: number): string {
	return value.toString(16).toUpperCase().padStart(width, '0');
}

export function getColumns(editor: HexEditorState) {
	const offsetWidth = Math.max(4, formatHex(Math.max(0, editor.bytes.length - 1), 0).length);
	const hex = offsetWidth + 2;
	const ascii = hex + COLUMNS * 3 + 1;
	return { offsetWidth, hex, ascii, width: ascii + COLUMNS + 2 };
}
