import type { EditorPlugin } from '@8f4e/editor-core';
import { createWireConnections, type WireConnectionVisitor } from './connections';
import { LineDrawer } from './line-drawer';
import { resolveWireColors } from './wire-colors';

/** Draws WebGL wires independently of connector sprite presentation. */
export const wiresPlugin: EditorPlugin = {
	id: 'wires',
	setup: ({ store, events, renderRegistry }) => {
		const connections = createWireConnections(store, events);
		try {
			const unregisterLayer = renderRegistry.registerRenderLayer('afterSprites', ({ gl, palette }) => {
				const lines = new LineDrawer(gl);
				let colors = resolveWireColors(palette);
				const drawConnection: WireConnectionVisitor = (inputX, inputY, outputX, outputY, highlighted, callable) => {
					lines.drawLine(
						inputX,
						inputY,
						outputX,
						outputY,
						highlighted ? 2 : 1,
						highlighted ? colors.wireHighlighted : colors.wire,
						callable
					);
				};
				return {
					draw: ({ state, memoryViews, blockPositions }) => {
						lines.reset();
						if (state.dialogStack.length === 0) connections.visit(blockPositions, memoryViews.int32, drawConnection);
						lines.flush();
					},
					loadPalette: nextPalette => {
						colors = resolveWireColors(nextPalette);
					},
					releaseMemory: () => lines.releaseMemory(),
					destroy: () => lines.destroy(),
				};
			});
			return () => {
				connections.dispose();
				unregisterLayer();
			};
		} catch (error) {
			connections.dispose();
			throw error;
		}
	},
};
