import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type Editor, type EditorPluginContext } from '@8f4e/editor-core';
import { binConfigPlugin } from '@8f4e/editor-plugin-bin-config';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { configSizePlugin } from '@8f4e/editor-plugin-config-size';
import { createConfigToMemoryBinderPlugin } from '@8f4e/editor-plugin-config-to-memory-binder';
import { urlLoaderPlugin } from '@8f4e/editor-plugin-url-loader';
import { createAsciiCanvasRenderer, readAsciiViewport } from '@8f4e/web-ui-testing';
import { expect, test, vi } from 'vitest';

test('contributes a loading indicator, loads bytes, and publishes size constants', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 384;
	canvas.style.width = '768px';
	canvas.style.height = '384px';
	document.body.appendChild(canvas);
	const project = parseProjectSource(`8f4e/v1
constants env
; @pos 4 2
constantsEnd
note config
; @pos 4 40
; @load bin.sound https://example.com/sample.pcm
; @size bin.sound ASSET_SOUND_SIZE
; @bind bin.sound &player:buffer
noteEnd
entry main
module player
; @pos 60 2
int[] buffer 4
moduleEnd
entryEnd`);
	const compiled = await compileProject(project);
	let finish!: (response: Response) => void;
	vi.stubGlobal(
		'fetch',
		vi.fn(
			() =>
				new Promise<Response>(resolve => {
					finish = resolve;
				})
		)
	);
	vi.stubGlobal('caches', undefined);
	let memory: Uint8Array | undefined;
	let store!: EditorPluginContext['store'];
	const plugin = createConfigToMemoryBinderPlugin({ getMemoryBytes: () => memory });
	let editor: Editor | undefined;
	try {
		editor = await initEditor(canvas, {
			renderer: createAsciiCanvasRenderer(canvas),
			initialProject: project,
			plugins: [
				configDirectivePlugin,
				codeRenderingPlugin,
				binConfigPlugin,
				urlLoaderPlugin,
				configSizePlugin,
				{
					...plugin,
					setup: context => {
						store = context.store;
						return plugin.setup(context);
					},
				},
			],
		});
		editor.state.editorMode = 'edit';
		await vi.waitFor(() =>
			expect(editor!.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
				{ id: 'load:https://example.com/sample.pcm', message: 'Loading bin.sound...', status: 'loading' },
			])
		);
		editor.pauseRendering();
		editor.renderFrame();
		memory = new Uint8Array(65536);
		store.set('compiler.result', {
			...compiled,
			inputRevision: editor.state.compilerInputRevision,
			memoryGeneration: 1,
		});
		finish(new Response(new Uint8Array([1, 2, 3, 4, 5, 6])));
		await vi.waitFor(() =>
			expect(editor!.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		const target = compiled.memoryPlan.modules.player.memory.buffer;
		expect([...memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(editor.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toContain(
			'const ASSET_SOUND_SIZE 6'
		);
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/url-assets-loaded.viewport.snap');
	} finally {
		editor?.dispose();
		canvas.remove();
		vi.unstubAllGlobals();
	}
});
