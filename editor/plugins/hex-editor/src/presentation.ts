import type { GridSize } from '@8f4e/editor-state-types';
import type { GlyphIds } from '@8f4e/web-ui';
import { COLUMNS, formatHex, getColumns, type HexEditorState, maxFirstRow, ROWS, totalRows } from './model';

const hexGlyphs = (value: number, width: number): GlyphIds =>
	Array.from(formatHex(value, width), character => character.charCodeAt(0));

const byteGlyphs = Array.from({ length: 256 }, (_, byte) => ({
	hex: hexGlyphs(byte, 2),
	ascii: byte >= 32 && byte < 127 ? byte : 46,
}));

function prepareScrollbar(editor: HexEditorState, rowHeight: number) {
	const trackHeight = ROWS * rowHeight;
	const max = maxFirstRow(editor);
	const height = max === 0 ? trackHeight : Math.max(rowHeight, Math.round((trackHeight * ROWS) / totalRows(editor)));
	const top = max === 0 ? 0 : Math.round(((trackHeight - height) * editor.firstRow) / max);
	return { trackHeight, top, height };
}

/** Prepare visible glyphs and pixel positions only when data, interaction or layout changes. */
export function prepareHexPresentation(editor: HexEditorState, width: number, { vGrid, hGrid }: GridSize) {
	const columns = getColumns(editor);
	const positions = Array.from({ length: COLUMNS }, (_, col) => ({
		hexX: (columns.hex + col * 3) * vGrid,
		asciiX: (columns.ascii + col) * vGrid,
		pendingX: (columns.hex + col * 3 + 1) * vGrid,
	}));
	const visibleRows = Math.min(ROWS, totalRows(editor) - editor.firstRow);
	const rows = Array.from({ length: visibleRows }, (_, row) => {
		const offset = (editor.firstRow + row) * COLUMNS;
		const y = row * hGrid;
		const cells = positions.slice(0, Math.min(COLUMNS, editor.bytes.length - offset)).map((position, col) => {
			const index = offset + col;
			const byte = editor.bytes[index];
			const selected = editor.selected === index;
			const pending = selected ? editor.pendingDigit : undefined;
			return {
				...position,
				selected,
				glyphs: byteGlyphs[byte],
				pending: pending === undefined ? undefined : byteGlyphs[(pending << 4) | (byte & 15)],
			};
		});
		return { y, underlineY: y + hGrid - 1, offset: hexGlyphs(offset, columns.offsetWidth), cells };
	});
	const scrollbarWidth = vGrid * 2;
	return {
		columns,
		rows,
		width,
		cellWidth: vGrid,
		hexWidth: vGrid * 2,
		rowHeight: hGrid,
		scrollbarX: width - scrollbarWidth,
		scrollbarWidth,
		scrollbar: prepareScrollbar(editor, hGrid),
	};
}

export interface HexWidget {
	editor: HexEditorState;
	x: number;
	y: number;
	presentation: ReturnType<typeof prepareHexPresentation>;
}
