import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { getCompiledModuleForCodeBlock } from '@8f4e/editor-state';
import { createFunctionId, createProjectModuleId } from '@8f4e/language-spec';
import { type GlyphIds, textToGlyphIds } from '@8f4e/web-ui';

const callableConnector = textToGlyphIds('[>]');

export const entryOutlinesPlugin: EditorPlugin = {
	id: 'entry-outlines',
	setup: ({ renderRegistry, store }) => {
		const state = store.getState();
		let glyphsByName = new Map<string, GlyphIds>();
		const prepare = () => {
			const { blocks, path } = state.project.activeLevel;
			const referencedCallableIds = new Set<string>();
			for (const block of blocks) {
				if (block.blockType !== 'module') continue;
				for (const binding of getCompiledModuleForCodeBlock(block, state)?.callableBindings ?? []) {
					referencedCallableIds.add(binding.connectionId);
				}
			}
			const nextGlyphsByName = new Map<string, GlyphIds>();
			const entries = state.project.entryBounds.map(bounds => {
				const glyphs = glyphsByName.get(bounds.entryName) ?? textToGlyphIds(bounds.entryName);
				nextGlyphsByName.set(bounds.entryName, glyphs);
				const callableId = createFunctionId(createProjectModuleId(path, bounds.entryName), []);
				return { bounds, glyphs, hasCallableConnector: referencedCallableIds.has(callableId) };
			});
			glyphsByName = nextGlyphsByName;
			return entries;
		};
		let entries = prepare();
		const update = () => {
			entries = prepare();
		};
		store.subscribe('project.entryBounds', update);
		store.subscribe('compiler.result', update);
		const unregister = renderRegistry.registerCanvasBackgroundDrawer(({ draw, viewport }) => {
			const selectedEntry = state.project.activeLevel.selectedBlock?.entry;
			const { vGrid, hGrid } = viewport;
			draw.startGroup(-viewport.x, -viewport.y);
			for (const {
				bounds: { entryName, x, y, width, height },
				glyphs,
				hasCallableConnector,
			} of entries) {
				const color = entryName === selectedEntry ? PALETTE_INDICES.strokeStrong : PALETTE_INDICES.strokeBase;
				draw.drawFill(x, y, color, width, 1);
				draw.drawFill(x, y + height - 1, color, width, 1);
				draw.drawFill(x, y, color, 1, height);
				draw.drawFill(x + width - 1, y, color, 1, height);
				if (hasCallableConnector) {
					const connectorX = x + vGrid;
					draw.drawFill(connectorX, y, PALETTE_INDICES.surfaceOverlay, 3 * vGrid, hGrid);
					draw.drawGlyphs(connectorX, y, callableConnector, PALETTE_INDICES.secondaryBase);
				}
				draw.drawGlyphs(x + (hasCallableConnector ? 5 : 1) * vGrid, y, glyphs, PALETTE_INDICES.inkStrong);
			}
			draw.endGroup();
		});
		return () => {
			unregister();
			store.unsubscribe('project.entryBounds', update);
			store.unsubscribe('compiler.result', update);
		};
	},
};
