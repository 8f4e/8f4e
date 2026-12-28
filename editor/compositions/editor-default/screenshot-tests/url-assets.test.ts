import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type Editor, type EditorPluginContext } from '@8f4e/editor-core';
import { mountDefaultEditor } from '@8f4e/editor-default';
import { binConfigPlugin } from '@8f4e/editor-plugin-bin-config';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { configSizePlugin } from '@8f4e/editor-plugin-config-size';
import { createConfigToMemoryBinderPlugin } from '@8f4e/editor-plugin-config-to-memory-binder';
import { createMouseInputPlugin } from '@8f4e/editor-plugin-mouse-input';
import { urlLoaderPlugin } from '@8f4e/editor-plugin-url-loader';
import { resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { createAsciiCanvasRenderer, readAsciiViewport } from '@8f4e/web-ui-testing';
import { Engine } from 'glugglugglug';
import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

test('runs the worker with an empty buffer while a sample loads, then reads the bound bytes', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 384;
	document.body.appendChild(canvas);
	const url = 'https://example.com/pending.pcm';
	const source = `8f4e/v1
note config
; @config recompileDebounceDelay 0
; @config workerRuntime.enabled true
; @loadUrl bin.sound ${url}
; @size bin.sound SOUND_SIZE
; @bind bin.sound &player:buffer
noteEnd
entry main
module player
use env
int[] buffer SOUND_SIZE/4
int observed
int ticks
push ticks
add 1
store &ticks
push &buffer
load
store &observed
moduleEnd
entryEnd`;
	const fetch = globalThis.fetch;
	let finish!: (response: Response) => void;
	const pending = new Promise<Response>(resolve => {
		finish = resolve;
	});
	vi.stubGlobal('fetch', (input: RequestInfo | URL, options?: RequestInit) =>
		input === url ? pending : fetch(input, options)
	);
	vi.stubGlobal('caches', undefined);
	const storageNamespace = 'pending-url-asset';
	let editor: Awaited<ReturnType<typeof mountDefaultEditor>> | undefined;
	try {
		editor = await mountDefaultEditor(canvas, {
			initialProjectUrl: `data:text/plain,${encodeURIComponent(source)}`,
			storage: sessionStorage,
			storageNamespace,
		});
		const { state } = editor;
		const env = () => state.project.rootLevel.blocks.find(block => block.name === 'env')?.code;
		await expect
			.poll(() => state.loadingIndicators.find(item => item.id === 'plugin:worker-runtime')?.status)
			.toBe('done');
		await expect.poll(env).toContain('const SOUND_SIZE 0');
		expect(state.codeErrors['config-size']).toEqual([]);
		expect(state.codeErrors['config-to-memory-binder']).toEqual([]);
		await expect
			.poll(
				() => {
					const ticks = state.compiler.result.memoryPlan.modules.player?.memory.ticks;
					return ticks && state.callbacks.getWordFromMemory?.(ticks.allocationUnitAddress);
				},
				{ timeout: 10000 }
			)
			.toBeGreaterThan(0);
		expect(state.compiler.result.memoryPlan.modules.player.memory.buffer.numberOfElements).toBe(0);

		finish(new Response(Uint8Array.of(42, 0, 0, 0)));
		await expect.poll(env).toContain('const SOUND_SIZE 4');
		await expect
			.poll(
				() => {
					const observed = state.compiler.result.memoryPlan.modules.player?.memory.observed;
					return observed && state.callbacks.getWordFromMemory?.(observed.allocationUnitAddress);
				},
				{ timeout: 10000 }
			)
			.toBe(42);
		expect(state.compiler.result.inputRevision).toBe(state.compilerInputRevision);
		expect(state.codeErrors.compiler).toEqual([]);
	} finally {
		editor?.dispose();
		sessionStorage.removeItem(`project_${storageNamespace}`);
		canvas.remove();
		vi.unstubAllGlobals();
	}
});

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
; @loadUrl bin.sound https://example.com/sample.pcm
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
		expect(editor.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toContain(
			'const ASSET_SOUND_SIZE 0'
		);
		store.set('compiler.result', {
			...compiled,
			inputRevision: editor.state.compilerInputRevision,
			memoryGeneration: 1,
		});
		finish(new Response(new Uint8Array([1, 2, 3, 4, 5, 6])));
		await vi.waitFor(() =>
			expect(editor!.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		expect(editor.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toContain(
			'const ASSET_SOUND_SIZE 6'
		);
		const target = compiled.memoryPlan.modules.player.memory.buffer;
		expect([...memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/url-assets-loaded.viewport.snap');
	} finally {
		editor?.dispose();
		canvas.remove();
		vi.unstubAllGlobals();
	}
});

test('scrolls the directory picker at the block edge and saves the selected file URL', async () => {
	const directory = 'https://example.com/samples/';
	const directUrl = 'https://example.com/direct.pcm';
	const files = Array.from({ length: 10 }, (_, index) => `${directory}sample-${index}.pcm`);
	const firstStepUrl = files[5];
	const selectedUrl = files.at(-1)!;
	const project = parseProjectSource(`8f4e/v1
note config
; @pos 4 2
; @mode edit
; @loadUrl bin.direct ${directUrl}
; @loadUrl bin.sample ${directory} browse
noteEnd
entry main
entryEnd`);
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 240;
	canvas.style.outline = 'none';
	document.body.appendChild(canvas);
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) => {
			if (url === `${directory}index.uri`) return new Response(files.join('\n'));
			if (url === directUrl) return new Response(Uint8Array.of(1));
			if (url === firstStepUrl) return new Response(Uint8Array.of(2));
			if (url === selectedUrl) return new Response(Uint8Array.of(2, 255));
			return new Response(null, { status: 404 });
		})
	);
	vi.stubGlobal('caches', undefined);
	let editor: Editor | undefined;
	try {
		editor = await initEditor(canvas, {
			renderer: new Engine(canvas),
			initialProject: project,
			plugins: [
				codeBlockBackgroundPlugin,
				codeRenderingPlugin,
				createMouseInputPlugin({ inputTarget: canvas }),
				binConfigPlugin,
				urlLoaderPlugin,
			],
		});
		editor.pauseRendering();
		const { state } = editor;
		const block = state.project.activeLevel.blocks.find(block => block.name === 'config')!;
		await expect.poll(() => block.gaps).toMatchObject([{ sourceLineIndex: 4, heightInRows: 6 }]);
		await expect.poll(() => resolveConfigValue(state, '', 'bin.direct')).toEqual(Uint8Array.of(1));
		expect(resolveConfigValue(state, '', 'bin.sample')).toBeUndefined();

		const { hGrid, vGrid } = state.viewport;
		state.viewport.x = block.x - 4 * vGrid;
		state.viewport.y = block.y - 2 * hGrid;
		const [gap] = block.gaps;
		const blockRight = () => block.x - state.viewport.x + block.width;
		const top = block.y - state.viewport.y + gap.startGridRow * hGrid;
		const bottom = top + gap.heightInRows * hGrid;
		const upButtonY = top + 1.5 * hGrid;
		const downButtonY = bottom - 0.5 * hGrid;
		const clickScrollbar = (y: number) => userEvent.click(canvas, { position: { x: blockRight() - vGrid, y } });
		const clickBottomFile = () =>
			userEvent.click(canvas, { position: { x: blockRight() - 3 * vGrid, y: downButtonY } });

		await clickScrollbar(downButtonY);
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: gap.focusTarget });
		await clickScrollbar(downButtonY);
		await clickScrollbar(upButtonY);
		await clickBottomFile();
		await expect.poll(() => resolveConfigValue(state, '', 'bin.sample')).toEqual(Uint8Array.of(2));

		await clickScrollbar(bottom - hGrid - 1);
		await clickBottomFile();
		await expect.poll(() => resolveConfigValue(state, '', 'bin.sample')).toEqual(Uint8Array.of(2, 255));
		expect(serializeToProject(state).notes.find(note => note.code[0] === 'note config')?.code).toContain(
			`; @loadUrl bin.sample ${selectedUrl} browse`
		);
		expect(block.gaps).toMatchObject([{ sourceLineIndex: 4, heightInRows: 6 }]);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('directory-file-picker');
	} finally {
		editor?.dispose();
		canvas.remove();
		vi.unstubAllGlobals();
	}
});
