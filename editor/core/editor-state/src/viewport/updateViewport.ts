import type { EditorLifecycleEvents, EventDispatcher, ProjectLevel, State } from '@8f4e/editor-state-types';
import getProjectViewportPosition from './getProjectViewportPosition';

/** A first visit awaiting settled geometry, scoped to its editor state and project level. */
const pendingProjectViewport = new WeakMap<State, ProjectLevel>();

/** Discard an unplaced project when navigation or replacement supersedes it. */
export function cancelPendingProjectViewport(state: State): void {
	pendingProjectViewport.delete(state);
}

/**
 * Applies viewport position updates through a single commit path.
 */
export default function updateViewport(
	state: State,
	x: number,
	y: number,
	events: EventDispatcher,
	source?: EditorLifecycleEvents['viewportChanged']['source']
): boolean {
	// An explicit navigation takes ownership of the view even if its target is the current position.
	if (source !== undefined) cancelPendingProjectViewport(state);
	const { viewport } = state;
	const { x: previousX, y: previousY } = viewport;
	const nextX = Math.round(x);
	const nextY = Math.round(y);

	// A pan along one axis must retain the other axis's subpixel center.
	if (nextX !== previousX) viewport.x = nextX;
	if (nextY !== previousY) viewport.y = nextY;
	return notifyViewportChanged(state, events, previousX, previousY, source);
}

/** Publish the pixel displacement after a camera or geometry change. */
export function notifyViewportChanged(
	state: State,
	events: EventDispatcher,
	previousX: number,
	previousY: number,
	source?: EditorLifecycleEvents['viewportChanged']['source']
): boolean {
	const { x, y } = state.viewport;
	if (x === previousX && y === previousY) return false;
	const event: EditorLifecycleEvents['viewportChanged'] = { previousX, previousY, x, y };
	if (source !== undefined) event.source = source;
	events.dispatch('viewportChanged', event);
	return true;
}

/** Save a departing viewport without remembering a deferred first visit's placeholder. */
export function rememberCurrentProjectViewport(state: State): void {
	const { activeLevel } = state.project;
	if (pendingProjectViewport.get(state) !== activeLevel) {
		const { centerColumn, centerRow } = state.viewport;
		activeLevel.viewport = { centerColumn, centerRow };
	}
}

/** Once source has settled, restore memory immediately or defer first-visit placement until the grid is ready. */
export function placeCurrentProjectViewport(state: State, events: EventDispatcher): void {
	const project = state.project.activeLevel;
	cancelPendingProjectViewport(state);
	if (project.viewport) {
		const { x, y } = state.viewport;
		Object.assign(state.viewport, project.viewport);
		notifyViewportChanged(state, events, x, y);
		return;
	}
	if (!state.gridSizeReady) {
		pendingProjectViewport.set(state, project);
		updateViewport(state, 0, 0, events);
		return;
	}
	const { x, y } = getProjectViewportPosition(project, events);
	updateViewport(state, x, y, events);
}

/** Finish a pending first visit after the grid handoff settles layout. */
export function resolvePendingProjectViewport(state: State, events: EventDispatcher): void {
	if (!state.gridSizeReady) return;
	const pending = pendingProjectViewport.get(state);
	if (pending && pending === state.project.activeLevel) placeCurrentProjectViewport(state, events);
	else cancelPendingProjectViewport(state);
}
