import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { type GlyphIds, textToGlyphIds } from '@8f4e/web-ui';

export const entryOutlinesPlugin: EditorPlugin = {
	id: 'entry-outlines',
	setup: ({ renderRegistry, store }) => {
		const state = store.getState();
		let glyphsByName = new Map<string, GlyphIds>();
		const prepare = () => {
			const nextGlyphsByName = new Map<string, GlyphIds>();
			const entries = state.project.entryBounds.map(bounds => {
				const glyphs = glyphsByName.get(bounds.entryName) ?? textToGlyphIds(bounds.entryName);
				nextGlyphsByName.set(bounds.entryName, glyphs);
				return { bounds, glyphs };
			});
			glyphsByName = nextGlyphsByName;
			return entries;
		};
		let entries = prepare();
		const update = () => {
			entries = prepare();
		};
		store.subscribe('project.entryBounds', update);
		const unregister = renderRegistry.registerCanvasBackgroundDrawer(({ draw, viewport }) => {
			const selectedEntry = state.project.activeLevel.selectedBlock?.entry;
			draw.startGroup(-viewport.x, -viewport.y);
			for (const {
				bounds: { entryName, x, y, width, height },
				glyphs,
			} of entries) {
				const selected = entryName === selectedEntry;
				const color = selected ? PALETTE_INDICES.strokeStrong : PALETTE_INDICES.strokeBase;
				const thickness = selected ? 2 : 1;
				draw.drawFill(x, y, color, width, thickness);
				draw.drawFill(x, y + height - thickness, color, width, thickness);
				draw.drawFill(x, y, color, thickness, height);
				draw.drawFill(x + width - thickness, y, color, thickness, height);
				draw.drawGlyphs(x + viewport.vGrid, y, glyphs, PALETTE_INDICES.inkStrong);
			}
			draw.endGroup();
		});
		return () => {
			unregister();
			store.unsubscribe('project.entryBounds', update);
		};
	},
};
