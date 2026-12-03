import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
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
			const gap =
				state.focusedGap === undefined ? undefined : codeBlock?.gaps.find(gap => gap.focusTarget === state.focusedGap);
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
		store.subscribe('focusedGap', prepareFocusedHighlight);
		const level = state.project.activeLevel;
		refresh({ level, codeBlocks: level.blocks });
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(context => {
			const { draw, state, codeBlock } = context;
			const rendering = renderingByBlock.get(codeBlock)!;
			for (const { x, y, width, height, color } of rendering.highlights) draw.drawFill(x, y, color, width, height);
			renderRegistry.drawCodeBlockTextBackgrounds(context);
			if (state.project.activeLevel.selectedBlock === codeBlock) {
				draw.drawFill(
					0,
					focusedHighlight?.y ?? codeBlock.cursor.y,
					PALETTE_INDICES.primarySoft,
					focusedHighlight?.width ?? codeBlock.width,
					focusedHighlight?.height ?? state.viewport.hGrid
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
			store.unsubscribe('focusedGap', prepareFocusedHighlight);
			unregisterDrawer();
			renderingByBlock = new WeakMap();
		};
	},
};
