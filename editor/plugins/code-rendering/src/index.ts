import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { getFocusedGap } from '@8f4e/editor-state';
import type { CodeBlockLayoutsChangedEvent, EditorCodeBlock } from '@8f4e/editor-state-types';
import deriveBlockHighlights from './block-highlights/deriveBlockHighlights';
import deriveCodeBlockCodeCells from './deriveCodeBlockCodeCells';

export const codeRenderingPlugin: EditorPlugin = {
	id: 'code-rendering',
	setup: ({ store, events, renderRegistry }) => {
		const state = store.getState();
		let renderingByBlock = new WeakMap<
			EditorCodeBlock,
			{ cells: ReturnType<typeof deriveCodeBlockCodeCells>; highlights: ReturnType<typeof deriveBlockHighlights> }
		>();
		let focusedHighlight: { y: number; width: number; height: number } | undefined;
		const prepareFocusedHighlight = () => {
			const codeBlock = state.project.activeLevel.selectedBlock;
			const gap = codeBlock && getFocusedGap(codeBlock);
			focusedHighlight =
				gap && codeBlock
					? {
							y: gap.startGridRow * state.viewport.hGrid,
							width: codeBlock.width,
							height: gap.heightInRows * state.viewport.hGrid,
						}
					: undefined;
		};
		const refresh = ({ level, codeBlocks }: CodeBlockLayoutsChangedEvent) => {
			for (const block of codeBlocks) {
				renderingByBlock.set(block, {
					cells: deriveCodeBlockCodeCells(block),
					highlights: deriveBlockHighlights(block, state.viewport),
				});
			}
			if (level === state.project.activeLevel && level.selectedBlock && codeBlocks.includes(level.selectedBlock))
				prepareFocusedHighlight();
		};
		events.on('codeBlockLayoutsChanged', refresh);
		store.subscribe('project.activeLevel.selectedBlock', prepareFocusedHighlight);
		const level = state.project.activeLevel;
		refresh({ level, codeBlocks: level.blocks });
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(context => {
			const { draw, state, codeBlock } = context;
			const rendering = renderingByBlock.get(codeBlock)!;
			for (const { x, y, width, height, color } of rendering.highlights) draw.drawFill(x, y, color, width, height);
			renderRegistry.drawCodeBlockTextBackgrounds(context);
			if (state.project.activeLevel.selectedBlock === codeBlock && codeBlock.focus.kind === 'source') {
				draw.drawFill(0, codeBlock.focus.y, PALETTE_INDICES.primarySoft, codeBlock.width, state.viewport.hGrid);
			} else if (state.project.activeLevel.selectedBlock === codeBlock && focusedHighlight) {
				draw.drawFill(
					0,
					focusedHighlight.y,
					PALETTE_INDICES.primarySoft,
					focusedHighlight.width,
					focusedHighlight.height
				);
			}
			const rows = rendering.cells;
			for (let row = 0; row < rows.length; row++) {
				draw.drawResolvedText(state.viewport.vGrid, state.viewport.hGrid * row, rows[row]);
			}
		});
		return () => {
			events.off('codeBlockLayoutsChanged', refresh);
			store.unsubscribe('project.activeLevel.selectedBlock', prepareFocusedHighlight);
			unregisterDrawer();
			renderingByBlock = new WeakMap();
		};
	},
};
