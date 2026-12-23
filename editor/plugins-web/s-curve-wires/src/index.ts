import type { EditorPlugin } from '@8f4e/editor-core';
import { createWireConnections, type WireConnectionVisitor } from './connections';
import { createSCurveWireDrawer } from './s-curve-wire-drawer';

/** Draws pixelated S-curve connections. */
export const sCurveWiresPlugin: EditorPlugin = {
	id: 's-curve-wires',
	setup: ({ store, events, renderRegistry }) => {
		const connections = createWireConnections(store, events);
		try {
			const unregisterLayer = renderRegistry.registerRenderLayer('afterSprites', context => {
				const { gl, prefersReducedMotion } = context;
				const drawer = createSCurveWireDrawer(gl);
				let palette = context.palette;
				const drawConnection: WireConnectionVisitor = (inputX, inputY, outputX, outputY, highlighted, callable) => {
					drawer.drawWire(
						outputX,
						outputY,
						inputX,
						inputY,
						highlighted ? palette.rgba.strokeStrong : palette.rgba.strokeBase,
						callable,
						!prefersReducedMotion
					);
				};
				return {
					draw: frame => {
						drawer.reset();
						if (frame.state.dialogStack.length === 0) connections.visit(frame, drawConnection);
						drawer.flush(palette.isDark ? palette.rgba.white : palette.rgba.black);
					},
					loadPalette: nextPalette => {
						palette = nextPalette;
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
