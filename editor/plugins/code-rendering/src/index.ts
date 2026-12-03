import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import type { CodeBlockLayoutsChangedEvent, EditorCodeBlock } from '@8f4e/editor-state-types';
import deriveBlockHighlights from './block-highlights/deriveBlockHighlights';
import deriveCodeBlockCodeCells from './deriveCodeBlockCodeCells';

export const codeRenderingPlugin: EditorPlugin = {
	id: 'code-rendering',
	setup: ({ store, events, renderRegistry }) => {
		let renderingByBlock = new WeakMap<
			EditorCodeBlock,
			{ cells: ReturnType<typeof deriveCodeBlockCodeCells>; highlights: ReturnType<typeof deriveBlockHighlights> }
		>();
		const refresh = ({ codeBlocks }: CodeBlockLayoutsChangedEvent) => {
			const state = store.getState();
			for (const block of codeBlocks) {
				renderingByBlock.set(block, {
					cells: deriveCodeBlockCodeCells(block),
					highlights: deriveBlockHighlights(block, state.viewport),
				});
			}
		};
		events.on('codeBlockLayoutsChanged', refresh);
		const level = store.getState().project.activeLevel;
		refresh({ level, codeBlocks: level.blocks });
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(context => {
			const { draw, state, codeBlock } = context;
			const rendering = renderingByBlock.get(codeBlock)!;
			for (const { x, y, width, height, color } of rendering.highlights) draw.drawFill(x, y, color, width, height);
			renderRegistry.drawCodeBlockTextBackgrounds(context);
			if (state.project.activeLevel.selectedBlock === codeBlock) {
				const gap =
					state.focusedGap === undefined ? undefined : codeBlock.gaps.find(gap => gap.focusTarget === state.focusedGap);
				const y = gap ? gap.startGridRow * state.viewport.hGrid : codeBlock.cursor.y;
				const height = (gap?.heightInRows ?? 1) * state.viewport.hGrid;
				draw.drawFill(0, y, PALETTE_INDICES.primarySoft, codeBlock.width, height);
			}
			const rows = rendering.cells;
			for (let row = 0; row < rows.length; row++) {
				draw.drawResolvedText(state.viewport.vGrid, state.viewport.hGrid * row, rows[row]);
			}
		});
		return () => {
			events.off('codeBlockLayoutsChanged', refresh);
			unregisterDrawer();
			renderingByBlock = new WeakMap();
		};
	},
};
