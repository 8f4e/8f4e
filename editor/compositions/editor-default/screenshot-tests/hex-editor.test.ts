import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { binConfigPlugin } from '@8f4e/editor-plugin-bin-config';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { hexEditorPlugin } from '@8f4e/editor-plugin-hex-editor';
import { createKeyboardEditingPlugin } from '@8f4e/editor-plugin-keyboard-editing';
import { EMPTY_DEFAULT_PROJECT, setSourceCaret } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';

test('views and edits embedded bytes in a focused gap using native keyboard input', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 360;
	canvas.height = 256;
	canvas.style.outline = 'none';
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const encoded = btoa('Hello!\x00\xFF Embedded binary data in 8f4e. Scroll to see more.');
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: {
			...EMPTY_DEFAULT_PROJECT,
			notes: [
				{
					id: 0,
					code: [
						'note example',
						'; @pos 4 8',
						'; @mode edit',
						`; @config bin.kick ${encoded}`,
						'; @hex bin.kick',
						'noteEnd',
					],
				},
			],
		},
		plugins: [
			configDirectivePlugin,
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
			createKeyboardEditingPlugin({ inputTarget: canvas }),
			binConfigPlugin,
			hexEditorPlugin,
			{
				id: 'test-context',
				setup: services => {
					context = services;
					return () => {};
				},
			},
		],
	});
	try {
		editor.pauseRendering();
		const { store } = context;
		const state = editor.state;
		await expect.poll(() => state.loadingIndicators.find(item => item.id === 'text-editing')?.status).toBe('done');
		store.set('viewport.x', 0);
		store.set('viewport.y', 7 * state.viewport.hGrid);
		const block = state.project.activeLevel.blocks.find(block => block.name === 'example')!;
		store.set('project.activeLevel.selectedBlock', block);
		setSourceCaret(store, 4, 0);
		canvas.focus();
		await userEvent.keyboard('{ArrowDown}{ArrowRight}41');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: block.gaps[0].focusTarget });
		expect(block.code).toContain('; @config bin.kick [long:0]');
		expect(atob(block.parsedDirectives.find(directive => directive.name === 'config')!.args[1])).toMatch(/^HAllo!/);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('embedded-binary-asset');
		await userEvent.keyboard('{Escape}');
		expect(block.focus.kind).toBe('source');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
