import type { EditorPlugin } from '@8f4e/editor-core';
import { createWireConnections, type WireConnectionVisitor } from './connections';
import { createSCurveWireDrawer } from './s-curve-wire-drawer';

/** Draws pixelated S-curve connections. Views that omit entry titles can set `entryWires` to false. */
export function createSCurveWiresPlugin({ entryWires = true }: { entryWires?: boolean } = {}): EditorPlugin {
	return {
		id: 's-curve-wires',
		setup: ({ store, events, renderRegistry }) => {
			const connections = createWireConnections(store, events, entryWires);
			try {
				const unregisterLayer = renderRegistry.registerRenderLayer('afterSprites', ({ gl, palette }) => {
					const drawer = createSCurveWireDrawer(gl);
					let colors = palette.rgba;
					const drawConnection: WireConnectionVisitor = (inputX, inputY, outputX, outputY, highlighted, callable) => {
						drawer.drawWire(
							inputX,
							inputY,
							outputX,
							outputY,
							highlighted ? colors.strokeStrong : colors.strokeBase,
							callable
						);
					};
					return {
						draw: frame => {
							drawer.reset();
							if (frame.state.dialogStack.length === 0) connections.visit(frame, drawConnection);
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
}
