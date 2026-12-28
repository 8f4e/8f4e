import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { FONT_NAMES, type Font } from '@8f4e/sprite-generator';
import { getAppearanceFont } from '@8f4e/web-ui';
import { afterEach } from 'vitest';
import { createFontPreviewPlugin } from '../index';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

export function project(font: string = FONT_NAMES[0]) {
	return {
		...EMPTY_DEFAULT_PROJECT,
		notes: [{ id: 0, code: ['note settings', `; @config font ${font}`, 'noteEnd'] }],
	};
}

export function setup(defaultFont?: Font) {
	const inputTarget = new EventTarget() as HTMLElement;
	const { store, state, events, renderRegistry, install, dispose } = createPluginTestHarness({}, { gridSize: null });
	cleanups.push(dispose);
	events.dispatch('loadProject', { project: project() });
	const disposePlugin = install(createFontPreviewPlugin({ inputTarget, defaultFont }));
	const key = (key: string, options: KeyboardEventInit = {}, prevented = false) => {
		const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...options });
		if (prevented) event.preventDefault();
		inputTarget.dispatchEvent(event);
		return event;
	};
	return {
		state,
		store,
		events,
		font: () => getAppearanceFont(state, defaultFont),
		drawCanvasOverlays: renderRegistry.drawCanvasOverlays,
		key,
		disposePlugin,
	};
}
