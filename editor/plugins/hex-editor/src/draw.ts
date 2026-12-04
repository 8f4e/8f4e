import { PALETTE_INDICES as color } from '@8f4e/editor-palette';
import type { DrawContext } from '@8f4e/web-ui';
import type { HexWidget } from './presentation';

export function drawHexEditor(draw: DrawContext, { x, y, presentation }: HexWidget, focused: boolean) {
	const { rows, width, cellWidth, hexWidth, rowHeight, scrollbarX, scrollbarWidth, scrollbar } = presentation;
	draw.startGroup(x, y);
	draw.drawFill(0, 0, color.surfaceRaised1, width, scrollbar.trackHeight);
	for (const row of rows) {
		draw.drawGlyphs(0, row.y, row.offset, color.mutedSoft);
		for (const cell of row.cells) {
			const selected = focused && cell.selected;
			const pending = selected ? cell.pending : undefined;
			if (selected) {
				draw.drawFill(cell.hexX, row.y, color.selectionSurface, hexWidth, rowHeight);
				draw.drawFill(cell.asciiX, row.y, color.selectionSurface, cellWidth, rowHeight);
				if (pending) draw.drawFill(cell.pendingX, row.underlineY, color.selectionInk, cellWidth, 1);
			}
			const ink = selected ? color.selectionInk : color.inkBase;
			const { hex, ascii } = pending ?? cell.glyphs;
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
