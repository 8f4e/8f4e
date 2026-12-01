import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { onTestFinished, vi } from 'vitest';
import { createCodeBlockCopyPastePlugin } from '../index';

export function setup() {
	const fixture = createPluginTestHarness();
	onTestFinished(fixture.dispose);
	const { store, state, events, dispatchAsync } = fixture;
	let clipboard = '';
	const readClipboardText = vi.fn(async () => clipboard);
	const writeClipboardText = vi.fn(async (text: string) => {
		clipboard = text;
	});
	events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [
				{
					type: 'module',
					id: 0,
					entry: 'audio',
					code: ['module same', '; @pos 4 3', '; @group audio', 'int value 1', 'moduleEnd'],
				},
			],
		},
	});
	store.set('editorMode', 'edit');
	const uninstall = fixture.install(createCodeBlockCopyPastePlugin({ readClipboardText, writeClipboardText }));
	const paste = async (text: string, x = 80, y = 64) => {
		clipboard = text;
		await dispatchAsync('pasteCodeBlocks', { x, y });
	};
	const openMenu = async (codeBlock?: EditorCodeBlock) => {
		await dispatchAsync(
			'contextmenu',
			codeBlock ? { x: codeBlock.x - state.viewport.x + 8, y: codeBlock.y - state.viewport.y + 8 } : { x: 600, y: 300 }
		);
		return state.contextMenu.items;
	};
	return { state, store, dispatchAsync, paste, openMenu, readClipboardText, writeClipboardText, uninstall };
}
