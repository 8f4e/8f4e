import { PALETTE_INDICES as color } from '@8f4e/editor-palette';
import type { DrawContext } from '@8f4e/web-ui';
import { byteGlyphs, type HexWidget } from './presentation';

export function drawHexEditor(
	draw: DrawContext,
	{ editor, x, y, presentation }: HexWidget,
	focused: boolean,
	memoryBytes: Uint8Array
) {
	const { rows, width, cellWidth, hexWidth, rowHeight, scrollbarX, scrollbarWidth, scrollbar } = presentation;
	const { source } = editor;
	if (source.kind === 'memory' && source.byteAddress + source.byteLength > memoryBytes.length) return;
	const bytes = source.kind === 'config' ? source.bytes : memoryBytes;
	const byteAddress = source.kind === 'config' ? 0 : source.byteAddress;
	draw.startGroup(x, y);
	draw.drawFill(0, 0, color.surfaceRaised1, width, scrollbar.trackHeight);
	for (const row of rows) {
		draw.drawGlyphs(0, row.y, row.offsetGlyphs, color.mutedSoft);
		for (let column = 0; column < row.cells.length; column++) {
			const cell = row.cells[column];
			const index = row.offset + column;
			const byte = bytes[byteAddress + index];
			const selected = focused && editor.selected === index;
			const pending = selected ? editor.pendingDigit : undefined;
			if (selected) {
				draw.drawFill(cell.hexX, row.y, color.selectionSurface, hexWidth, rowHeight);
				draw.drawFill(cell.asciiX, row.y, color.selectionSurface, cellWidth, rowHeight);
				if (pending !== undefined) draw.drawFill(cell.pendingX, row.underlineY, color.selectionInk, cellWidth, 1);
			}
			const ink = selected ? color.selectionInk : color.inkBase;
			const { hex, ascii } = byteGlyphs[pending === undefined ? byte : (pending << 4) | (byte & 15)];
			draw.drawGlyphs(cell.hexX, row.y, hex, ink);
			if (ascii !== 32) draw.drawSprite(cell.asciiX, row.y, ascii, ink);
		}
	}
	draw.drawFill(scrollbarX, 0, color.surfaceRaised3, scrollbarWidth, scrollbar.trackHeight);
	draw.drawFill(
		scrollbarX,
		scrollbar.top,
		focused ? color.selectionSurface : color.mutedSoft,
		scrollbarWidth,
		scrollbar.height
	);
	draw.endGroup();
}
