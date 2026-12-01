import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { onTestFinished, vi } from 'vitest';
import { createTouchInputPlugin, type TouchInputOptions } from '../index';

export function setup(axis?: TouchInputOptions['axis']) {
	const inputTarget = Object.assign(new EventTarget(), {
		style: { touchAction: 'pan-y' },
		getBoundingClientRect: () => ({ left: 0, top: 0 }),
		clientWidth: 640,
		clientHeight: 480,
	}) as unknown as HTMLElement;
	const fixture = createPluginTestHarness({}, { gridSize: null });
	onTestFinished(fixture.dispose);
	const { store, state, events } = fixture;
	events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
	const changed = vi.fn();
	events.on('viewportChanged', changed);
	const uninstall = fixture.install(createTouchInputPlugin({ inputTarget, axis }));
	const touch = (type: string, points: Array<{ clientX: number; clientY: number }> = []) => {
		const event = Object.assign(new Event(type, { cancelable: type !== 'touchcancel' }), { touches: points });
		inputTarget.dispatchEvent(event);
		return event;
	};
	return { state, store, events, inputTarget, touch, changed, uninstall };
}

export const finger = (clientX: number, clientY: number) => ({ clientX, clientY });
