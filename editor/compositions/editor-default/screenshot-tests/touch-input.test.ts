import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type Editor, type EditorPluginContext } from '@8f4e/editor-core';
import { createDefaultEditorPlugins } from '@8f4e/editor-default';
import { contextMenuPlugin } from '@8f4e/editor-plugin-context-menu';
import { displayRowToGridRow, EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { createAsciiCanvasRenderer, readAsciiViewport } from '@8f4e/web-ui-testing';
import type {} from '@vitest/browser-playwright';
import { expect, test, vi } from 'vitest';
import { cdp } from 'vitest/browser';

test('coarse-pointer composition combines one-finger panning with mouse-compatible taps', async () => {
	const input = cdp();
	await input.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 384;
	document.body.append(canvas);
	let editor: Editor | undefined;
	let context!: EditorPluginContext;
	try {
		expect(window.matchMedia('(pointer: coarse)').matches).toBe(true);
		const plugins = createDefaultEditorPlugins({
			canvas,
			storage: { getItem: () => null, setItem: () => {} } as Storage,
			storageKey: 'touch-input-test',
			renderFrame: () => editor!.renderFrame(),
			getMemory: () => null,
			getCodeBuffer: () => new Uint8Array(),
			getAssertionSites: () => undefined,
			writeMemory: () => {},
		});
		editor = await initEditor(canvas, {
			renderer: createAsciiCanvasRenderer(canvas),
			initialProject: {
				...EMPTY_DEFAULT_PROJECT,
				notes: [
					{
						id: 1,
						code: ['note target', '; @pos 10 7', 'Drag with one finger', 'Tap to select this block', 'noteEnd'],
					},
				],
			},
			plugins: [
				...plugins,
				{
					id: 'test-context',
					setup: services => {
						context = services;
						return () => {};
					},
				},
			],
		});
		editor.pauseRendering();
		const state = editor.state;
		const targetBlock = () => state.project.activeLevel.blocks.find(block => block.name === 'target')!;
		const rect = canvas.getBoundingClientRect();
		const frame = window.frameElement!.getBoundingClientRect();
		const point = (x: number, y: number, id = 1) => ({
			x: frame.left + rect.left + x,
			y: frame.top + rect.top + y,
			id,
		});
		const points = (x: number, y: number) => [point(x, y)];
		const tap = async (x: number, y: number) => {
			await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(x, y)] });
			await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		};
		await expect
			.poll(async () => {
				const block = targetBlock();
				await tap(block.x - state.viewport.x + 8, block.y - state.viewport.y + 8);
				return state.project.activeLevel.selectedBlock?.name;
			})
			.toBe('target');
		await tap(400, 20);
		await expect.poll(() => state.project.activeLevel.selectedBlock).toBeUndefined();
		const { x: blockX, y: blockY } = targetBlock();
		const { x, y } = state.viewport;
		for (const id of ['jump-to-error', 'coordinate-grid']) {
			await expect.poll(() => state.loadingIndicators.find(item => item.id === `plugin:${id}`)?.status).toBe('done');
		}
		context.store.set('loadingIndicators', []);
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/before-touch-pan.viewport.snap');
		await expect
			.poll(async () => {
				await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(100, 130) });
				await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(120, 146) });
				await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(140, 162) });
				await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
				return { x: state.viewport.x, y: state.viewport.y };
			})
			.toEqual({ x: x - 40, y: y - 32 });
		const block = targetBlock();
		expect({ x: block.x, y: block.y }).toEqual({ x: blockX, y: blockY });
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		context.store.set('loadingIndicators', []);
		// Capture the settled view, not a transient spring offset from the touch gesture.
		const clock = vi.spyOn(performance, 'now').mockReturnValueOnce(performance.now() + 200);
		editor.renderFrame();
		clock.mockRestore();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/after-touch-pan.viewport.snap');
		await tap(block.x - state.viewport.x + 8, block.y - state.viewport.y + 8);
		await expect.poll(() => state.project.activeLevel.selectedBlock?.name).toBe('target');
		// Check source-line navigation and input layers through the real touch adapter.
		context.store.set('codeErrors.fixture', [
			{
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				lineNumber: 2,
				message: 'Touch fixture error',
			},
		]);
		await tap(620, 344);
		const errorRow = block.displayModel.sourceLineIndexToDisplayRow[2]!;
		expect(state.viewport.x).toBe(Math.round(block.x + block.width / 2 - 320));
		expect(state.viewport.y).toBe(
			Math.round(block.y + (displayRowToGridRow(errorRow, block.gaps) + 0.5) * state.viewport.hGrid - 192)
		);
		context.store.set('codeErrors.fixture', []);
	} finally {
		editor?.dispose();
		canvas.remove();
		await input.send('Emulation.setTouchEmulationEnabled', { enabled: false });
	}
});

test('portrait editor supports touch sliders, one-finger panning, and fitting dialogs', async () => {
	const input = cdp();
	await input.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
	const project = parseProjectSource(`8f4e/v1
constants env
; @pos 120 60
constantsEnd
entry main
module controls
; @pos 4 3
float gain 0.25
; @slider &gain 0 1 0.01
moduleEnd
entryEnd`);
	const compiled = await compileProject(project);
	const writeMemory = vi.fn();
	const canvas = document.createElement('canvas');
	canvas.width = 390;
	canvas.height = 720;
	canvas.style.outline = 'none';
	document.body.append(canvas);
	let editor: Editor | undefined;
	let context!: EditorPluginContext;
	try {
		editor = await initEditor(canvas, {
			renderer: createAsciiCanvasRenderer(canvas),
			initialProject: project,
			plugins: [
				contextMenuPlugin,
				{
					id: 'test-artifacts',
					setup: services => {
						context = services;
						return () => {};
					},
				},
				...createDefaultEditorPlugins({
					canvas,
					storage: { getItem: () => null, setItem: () => {} } as Storage,
					storageKey: 'phone-controls-test',
					renderFrame: () => editor!.renderFrame(),
					getMemory: () => null,
					getCodeBuffer: () => new Uint8Array(),
					getAssertionSites: () => undefined,
					writeMemory,
				}),
			],
		});
		editor.pauseRendering();
		const state = editor.state;
		context.store.set('compiler.result', {
			...compiled,
			inputRevision: state.compilerInputRevision,
			memoryGeneration: 1,
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'controls')!;
		await expect.poll(() => block.gaps.find(gap => gap.displayRow === 3)?.heightInRows).toBe(2);
		await expect.poll(() => canvas.style.touchAction).toBe('none');
		const rect = canvas.getBoundingClientRect();
		const frame = window.frameElement!.getBoundingClientRect();
		const point = (x: number, y: number, id = 1) => ({
			x: frame.left + rect.left + x,
			y: frame.top + rect.top + y,
			id,
		});
		const left = block.x + (block.lineNumberColumnWidth + 2) * state.viewport.vGrid - state.viewport.x;
		const width = block.width - (block.lineNumberColumnWidth + 2) * state.viewport.vGrid;
		const y = block.y + (displayRowToGridRow(3, block.gaps) + 1) * state.viewport.hGrid - state.viewport.y + 8;
		const viewport = { x: state.viewport.x, y: state.viewport.y };
		await input.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [point(left + width * 0.25, y)],
		});
		await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(left + width * 0.75, y)] });
		await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		expect(writeMemory).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, 0.75);
		expect(state.viewport).toMatchObject(viewport);
		const mousePoint = point(left + width * 0.5, y);
		await input.send('Input.dispatchMouseEvent', {
			type: 'mousePressed',
			x: mousePoint.x,
			y: mousePoint.y,
			button: 'left',
			buttons: 1,
			clickCount: 1,
		});
		await input.send('Input.dispatchMouseEvent', {
			type: 'mouseReleased',
			x: mousePoint.x,
			y: mousePoint.y,
			button: 'left',
			buttons: 0,
			clickCount: 1,
		});
		expect(writeMemory).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, 0.5);
		const writes = writeMemory.mock.calls.length;
		const points = (x: number, y: number) => [point(x, y)];
		await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(200, 400) });
		await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(240, 432) });
		await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		expect(state.viewport).toMatchObject({ x: viewport.x - 40, y: viewport.y - 32 });
		expect(writeMemory).toHaveBeenCalledTimes(writes);
		context.events.dispatch('contextmenu', { x: 20, y: 20 });
		await expect.poll(() => state.contextMenu.items.length).toBeGreaterThan(0);
		expect(state.contextMenu.open).toBe(true);
		context.store.set('loadingIndicators', []);
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/portrait-context-menu.viewport.snap');
		context.events.dispatch('closeContextMenu');
		const allowAudio = vi.fn();
		context.events.on('testAllowAudio', allowAudio);
		context.events.dispatch('addDialog', {
			id: 'phone-audio',
			title: 'Audio Permission',
			text: 'This project plays audio. Tap Allow to enable sound on your device.',
			buttons: [{ title: 'Allow', action: 'testAllowAudio' }],
		});
		context.store.set('loadingIndicators', []);
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot('./__snapshots__/portrait-audio-dialog.viewport.snap');
		// Tap the Allow button shown in the fixed portrait screenshot fixture.
		await input.send('Input.dispatchTouchEvent', {
			type: 'touchStart',
			touchPoints: [point(316, 408)],
		});
		await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect.poll(() => allowAudio.mock.calls.length).toBe(1);
		expect(state.dialogStack).toHaveLength(0);
	} finally {
		editor?.dispose();
		canvas.remove();
		await input.send('Emulation.setTouchEmulationEnabled', { enabled: false });
	}
});
