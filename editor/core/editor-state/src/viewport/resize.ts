import type { EventDispatcher, State } from '@8f4e/editor-state-types';
import { notifyViewportChanged } from './updateViewport';

/** Preserve the grid center and report any change in the pixel origin. */
export default function resize(state: State, width: number, height: number, events: EventDispatcher): void {
	const { x, y } = state.viewport;
	state.viewport.width = width;
	state.viewport.height = height;
	notifyViewportChanged(state, events, x, y);
}
