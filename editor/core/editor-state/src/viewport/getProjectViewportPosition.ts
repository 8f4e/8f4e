import type { EventDispatcher, Position, ProjectLevel } from '@8f4e/editor-state-types';

/** Request the initial pixel origin for a first visit. */
export default function getProjectViewportPosition(level: ProjectLevel, events: EventDispatcher): Position {
	const request = { level, position: { x: 0, y: 0 } };
	events.dispatch('resolveInitialProjectViewport', request);
	return request.position;
}
