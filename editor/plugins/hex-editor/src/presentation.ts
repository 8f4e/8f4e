import type { GridSize } from '@8f4e/editor-state-types';
import type { GlyphIds } from '@8f4e/web-ui';
import { formatHex, getByteLength, getColumns, type HexEditorState, maxFirstRow, totalRows } from './model';

const hexGlyphs = (value: number, width: number): GlyphIds =>
	Array.from(formatHex(value, width), character => character.charCodeAt(0));

export const byteGlyphs = Array.from({ length: 256 }, (_, byte) => ({
	hex: hexGlyphs(byte, 2),
	ascii: byte >= 32 && byte < 127 ? byte : 46,
}));

function prepareScrollbar(editor: HexEditorState, rowHeight: number) {
	const trackHeight = (editor.rows - 2) * rowHeight;
	const max = maxFirstRow(editor);
	const thumbHeight =
		max === 0
			? trackHeight
			: Math.min(trackHeight - 1, Math.max(rowHeight, Math.round((trackHeight * editor.rows) / totalRows(editor))));
	const travel = trackHeight - thumbHeight;
	return {
		trackHeight,
		thumbTop: rowHeight + (max === 0 ? 0 : Math.round((travel * editor.firstRow) / max)),
		thumbHeight,
		travel,
		bottomButtonY: rowHeight + trackHeight,
		canScrollUp: editor.firstRow > 0,
		canScrollDown: editor.firstRow < max,
	};
}

/** Prepare visible offsets and pixel positions independently of the current byte values. */
export function prepareHexPresentation(editor: HexEditorState, { vGrid, hGrid }: GridSize, width: number) {
	const columns = getColumns(editor);
	const positions = Array.from({ length: editor.columns }, (_, col) => ({
		hexX: (columns.hex + col * 3) * vGrid,
		asciiX: (columns.ascii + col) * vGrid,
		pendingX: (columns.hex + col * 3 + 1) * vGrid,
	}));
	const byteLength = getByteLength(editor.source);
	const visibleRows = Math.min(editor.rows, totalRows(editor) - editor.firstRow);
	const rows = Array.from({ length: visibleRows }, (_, row) => {
		const offset = (editor.firstRow + row) * editor.columns;
		const y = row * hGrid;
		const cells = positions.slice(0, byteLength - offset);
		return { y, underlineY: y + hGrid - 1, offset, offsetGlyphs: hexGlyphs(offset, columns.offsetWidth), cells };
	});
	const scrollbarWidth = vGrid * 2;
	return {
		columns,
		rows,
		width,
		height: editor.rows * hGrid,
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
