import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';

test('displays compact source for a large runtime directive argument', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 360;
	canvas.height = 128;
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: {
			...EMPTY_DEFAULT_PROJECT,
			notes: [{ id: 0, code: ['note example', '; @pos 4 8', `; @custom ${'abcd'.repeat(1024)}`, 'noteEnd'] }],
		},
		plugins: [
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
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
		context.store.set('viewport.x', 0);
		context.store.set('viewport.y', 7 * editor.state.viewport.hGrid);
		const block = editor.state.project.rootLevel.blocks.find(block => block.name === 'example')!;
		expect(block.code).toContain('; @custom [long:0]');
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('compact-directive-argument');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
