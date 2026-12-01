import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { onTestFinished } from 'vitest';
import { createKeyboardModeSwitchingPlugin } from '../index';

export function setup(mode: 'view' | 'edit' = 'view') {
	const inputTarget = new EventTarget() as HTMLElement;
	const { store, state, renderRegistry, install, dispose } = createPluginTestHarness();
	onTestFinished(dispose);
	store.set('editorMode', mode);
	const disposePlugin = install(createKeyboardModeSwitchingPlugin({ inputTarget }));
	const key = (key: string, options: KeyboardEventInit = {}) => {
		const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...options });
		inputTarget.dispatchEvent(event);
		return event;
	};
	return { state, drawCanvasOverlays: renderRegistry.drawCanvasOverlays, key, disposePlugin };
}
