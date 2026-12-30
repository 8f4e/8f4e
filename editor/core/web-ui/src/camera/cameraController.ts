import {
	type EventDispatcher,
	INPUT_LAYERS,
	type InternalPointerEvent,
	type State,
	type Viewport,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { createCameraTransition } from './cameraTransition';

/** Own the presented viewport and the input and state subscriptions for navigation transitions. */
export function createCameraController(
	store: StateManager<State>,
	events: EventDispatcher,
	prefersReducedMotion: boolean
) {
	const state = store.getState();
	const viewport: Viewport = { x: 0, y: 0, width: 0, height: 0, vGrid: 0, hGrid: 0 };
	const frame = { viewport, suppressBlockOffsets: false };
	const transition = createCameraTransition(state.viewport);
	const { onViewportChanged, reset } = transition;
	let activeLevel = state.project.activeLevel;
	const resetOnLevelChange = () => {
		const level = state.project.activeLevel;
		if (level === activeLevel) return;
		activeLevel = level;
		reset();
	};
	const guardPointerPress = (event: InternalPointerEvent) => {
		if (transition.isTransitioning() && !prefersReducedMotion) {
			event.stopPropagation = true;
			event.blocked = true;
		}
	};
	const inputGate = { capture: true, layer: INPUT_LAYERS.modalOverlay + 1 };
	events.on('viewportChanged', onViewportChanged);
	store.subscribe('project.activeLevel.blocks', resetOnLevelChange);
	events.on('gridSizeChanged', reset);
	events.on('pointerdown', guardPointerPress, inputGate);
	events.on('contextmenu', guardPointerPress, inputGate);

	return {
		sample(frameTime: number) {
			const camera = transition.sample(state.viewport, frameTime, prefersReducedMotion);
			viewport.width = state.viewport.width;
			viewport.height = state.viewport.height;
			viewport.vGrid = state.viewport.vGrid;
			viewport.hGrid = state.viewport.hGrid;
			viewport.x = camera.x;
			viewport.y = camera.y;
			frame.suppressBlockOffsets = camera.suppressBlockOffsets;
			return frame;
		},
		destroy() {
			events.off('viewportChanged', onViewportChanged);
			store.unsubscribe('project.activeLevel.blocks', resetOnLevelChange);
			events.off('gridSizeChanged', reset);
			events.off('pointerdown', guardPointerPress);
			events.off('contextmenu', guardPointerPress);
		},
	};
}
