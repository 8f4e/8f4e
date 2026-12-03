import { PALETTE_INDICES as color } from '@8f4e/editor-palette';
import type { GridSize } from '@8f4e/editor-state-types';
import type { DrawContext } from '@8f4e/web-ui';
import { COLUMNS, formatHex, getColumns, type HexEditorState, maxFirstRow, ROWS, totalRows } from './model';

export interface HexWidget {
	editor: HexEditorState;
	x: number;
	y: number;
	width: number;
}

export function scrollbar(editor: HexEditorState, rowHeight: number) {
	const trackHeight = ROWS * rowHeight;
	const max = maxFirstRow(editor);
	const height = max === 0 ? trackHeight : Math.max(rowHeight, Math.round((trackHeight * ROWS) / totalRows(editor)));
	const top = max === 0 ? 0 : Math.round(((trackHeight - height) * editor.firstRow) / max);
	return { trackHeight, top, height };
}

export function drawHexEditor(
	draw: DrawContext,
	{ editor, x, y, width }: HexWidget,
	{ vGrid, hGrid }: GridSize,
	focused: boolean
) {
	const columns = getColumns(editor);
	draw.startGroup(x, y);
	draw.drawFill(0, 0, color.surfaceRaised1, width, ROWS * hGrid);
	for (let row = 0; row < ROWS; row++) {
		const offset = (editor.firstRow + row) * COLUMNS;
		if (offset >= editor.bytes.length) break;
		const rowY = row * hGrid;
		draw.drawNumericText(0, rowY, formatHex(offset, columns.offsetWidth), color.mutedSoft);
		for (let col = 0; col < COLUMNS && offset + col < editor.bytes.length; col++) {
			const index = offset + col;
			const selected = focused && editor.selected === index;
			const hexX = (columns.hex + col * 3) * vGrid;
			const asciiX = (columns.ascii + col) * vGrid;
			let byte = editor.bytes[index];
			const pending = selected ? editor.pendingDigit : undefined;
			if (pending !== undefined) byte = (pending << 4) | (byte & 15);
			if (selected) {
				draw.drawFill(hexX, rowY, color.selectionSurface, vGrid * 2, hGrid);
				draw.drawFill(asciiX, rowY, color.selectionSurface, vGrid, hGrid);
				if (pending !== undefined) draw.drawFill(hexX + vGrid, rowY + hGrid - 1, color.selectionInk, vGrid, 1);
			}
			const ink = selected ? color.selectionInk : color.inkBase;
			draw.drawNumericText(hexX, rowY, formatHex(byte, 2), ink);
			const glyph = byte >= 32 && byte < 127 ? byte : 46;
			if (glyph !== 32) draw.drawSprite(asciiX, rowY, glyph, ink);
		}
	}
	const bar = scrollbar(editor, hGrid);
	const barX = width - vGrid;
	draw.drawFill(barX, 0, color.surfaceRaised3, vGrid, bar.trackHeight);
	draw.drawFill(barX, bar.top, focused ? color.selectionSurface : color.mutedSoft, vGrid, bar.height);
	draw.endGroup();
}
