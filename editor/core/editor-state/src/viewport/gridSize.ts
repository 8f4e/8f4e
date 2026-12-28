import type { EventDispatcher, GridSize, State } from '@8f4e/editor-state-types';
import { notifyViewportChanged, resolvePendingProjectViewport } from './updateViewport';

/** A grid change is pending; continue using the previously installed dimensions until it resolves. */
export function markGridSizePending(state: State): void {
	state.gridSizeReady = false;
}

/** Mark the current installed grid ready and finish pending first-visit placement. Requires positive installed dimensions. */
export function settleGridSize(state: State, events: EventDispatcher): void {
	if (state.gridSizeReady) return;
	state.gridSizeReady = true;
	resolvePendingProjectViewport(state, events);
}

/** Install positive grid dimensions and synchronously settle layout and pending initial placement. */
export function setGridSize(state: State, events: EventDispatcher, { vGrid, hGrid }: GridSize): void {
	const { viewport } = state;
	if (viewport.vGrid !== vGrid || viewport.hGrid !== hGrid) {
		markGridSizePending(state);
		const { x, y } = viewport;
		const firstGrid = viewport.vGrid === 0;
		viewport.vGrid = vGrid;
		viewport.hGrid = hGrid;
		// Before the first grid, explicit navigation can only specify a pixel origin.
		if (firstGrid) {
			viewport.x = x;
			viewport.y = y;
		}
		events.dispatch('gridSizeChanged');
		notifyViewportChanged(state, events, x, y);
	}
	settleGridSize(state, events);
}
