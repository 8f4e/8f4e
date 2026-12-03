import type { EditorPlugin } from '@8f4e/editor-core';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { onTestFinished } from 'vitest';

class TestKeyboardEvent extends Event {
	key: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	constructor(type: string, options: KeyboardEventInit = {}) {
		super(type, { cancelable: true });
		this.key = options.key ?? '';
		this.ctrlKey = options.ctrlKey ?? false;
		this.metaKey = options.metaKey ?? false;
		this.altKey = options.altKey ?? false;
		this.shiftKey = options.shiftKey ?? false;
	}
}
export function setup(
	createPlugin: (options: { inputTarget: HTMLElement }) => EditorPlugin,
	mode: 'view' | 'edit' = 'edit'
) {
	const inputTarget = Object.assign(new EventTarget(), {
		ownerDocument: { defaultView: { KeyboardEvent: TestKeyboardEvent, FocusEvent: Event } },
	}) as unknown as HTMLElement;
	const { events, store, state, renderRegistry, install, dispose } = createPluginTestHarness();
	onTestFinished(dispose);
	events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [{ type: 'module', id: 0, entry: 'main', code: ['module main', 'push 1', 'drop', 'moduleEnd'] }],
		},
	});
	store.set('editorMode', mode);
	const block = state.project.activeLevel.blocks.find(block => block.name === 'main')!;
	store.set('project.activeLevel.selectedBlock', block);
	block.focus = { kind: 'source', row: 1, col: 6, y: 0 };
	const disposePlugin = install(createPlugin({ inputTarget }));
	const key = (key: string, options: KeyboardEventInit = {}) => {
		const event = new TestKeyboardEvent('keydown', { key, ...options });
		inputTarget.dispatchEvent(event);
		return event;
	};
	const keyUp = (key: string) => inputTarget.dispatchEvent(new TestKeyboardEvent('keyup', { key }));
	const paste = (text: string) => {
		const event = Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { getData: () => text } });
		inputTarget.dispatchEvent(event);
		return event;
	};
	const blur = () => inputTarget.dispatchEvent(new Event('blur'));
	return {
		inputTarget,
		state,
		store,
		events,
		block,
		key,
		keyUp,
		paste,
		blur,
		disposePlugin,
		drawCodeBlock: renderRegistry.drawCodeBlock,
	};
}
