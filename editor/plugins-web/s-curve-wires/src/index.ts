import type { EditorPlugin } from '@8f4e/editor-core';
import { createWireConnections, type WireConnectionVisitor } from '@8f4e/editor-wire-geometry';
import { createSCurveWireDrawer } from './s-curve-wire-drawer';

/** Draws pixelated S-curve connections without installing another wire renderer. */
export const sCurveWiresPlugin: EditorPlugin = {
	id: 's-curve-wires',
	setup: ({ store, events, renderRegistry }) => {
		const connections = createWireConnections(store, events);
		try {
			const unregisterLayer = renderRegistry.registerRenderLayer('afterSprites', ({ gl, palette }) => {
				const drawer = createSCurveWireDrawer(gl);
				let colors = palette.rgba;
				const drawConnection: WireConnectionVisitor = (inputX, inputY, outputX, outputY, selected) => {
					drawer.drawWire(
						inputX,
						inputY,
						outputX,
						outputY,
						selected ? 2 : 1,
						selected ? colors.strokeStrong : colors.strokeBase
					);
				};
				return {
					draw: ({ state, memoryViews, blockPositions }) => {
						drawer.reset();
						if (state.dialogStack.length === 0) connections.visit(blockPositions, memoryViews.int32, drawConnection);
						drawer.flush();
					},
					loadPalette: nextPalette => {
						colors = nextPalette.rgba;
					},
					releaseMemory: drawer.releaseMemory,
					destroy: drawer.destroy,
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
