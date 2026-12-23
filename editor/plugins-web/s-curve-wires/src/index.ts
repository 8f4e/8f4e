import type { EditorPlugin } from '@8f4e/editor-core';
import { createWireConnections, type WireConnectionVisitor } from './connections';
import { createSCurveWireDrawer } from './s-curve-wire-drawer';

/** Draws pixelated S-curve connections. */
export const sCurveWiresPlugin: EditorPlugin = {
	id: 's-curve-wires',
	setup: ({ store, events, renderRegistry }) => {
		const connections = createWireConnections(store, events);
		try {
			const unregisterLayer = renderRegistry.registerRenderLayer('afterSprites', ({ gl, palette }) => {
				const drawer = createSCurveWireDrawer(gl);
				let colors = palette.rgba;
				let animate = true;
				const drawConnection: WireConnectionVisitor = (inputX, inputY, outputX, outputY, highlighted, callable) => {
					drawer.drawWire(
						outputX,
						outputY,
						inputX,
						inputY,
						highlighted ? colors.strokeStrong : colors.strokeBase,
						callable,
						animate && !callable ? (highlighted ? 1 : 0.6) : 0
					);
				};
				return {
					draw: frame => {
						drawer.reset();
						animate = !frame.prefersReducedMotion;
						if (frame.state.dialogStack.length === 0) connections.visit(frame, drawConnection);
						drawer.flush(frame.frameTime, colors.highlightBase);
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
