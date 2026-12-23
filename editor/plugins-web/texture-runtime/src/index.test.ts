import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { resolvePalette } from '@8f4e/editor-palette';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import initState, { applyCodeBlockSourceEdits, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { createEditorRenderRegistry, type FrameBlockPosition } from '@8f4e/web-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeWebGl } from './__tests__/fake-webgl';
import { createTextureRuntimePlugin } from './index';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.restoreAllMocks();
});

const settings = '; @config textureRuntime.enabled true';

async function program(pixel = '0x44332211', config = settings, padded = false, source?: string) {
	const project = parseProjectSource(
		source ??
			`8f4e/v1
note config
${config}
noteEnd
entry main
module screen
; @pos 4 4
; @textureUpload &rgba rgba 1 1\n; @texture &rgba 32 1 1
${padded ? 'int padding 0' : ''}
int rgba 0
int frames 0
push frames
push 1
add
store &frames
push ${pixel}
store &rgba
moduleEnd
entryEnd`
	);
	const compiled = await compileProject(project);
	const { minPages, maxPages } = compiled.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
	(instance.exports.initDefaults as CallableFunction)();
	return { project, compiled, memory };
}

async function setup({
	config = settings,
	hold = false,
	deferMetadata = false,
	source,
}: {
	config?: string;
	hold?: boolean;
	deferMetadata?: boolean;
	source?: string;
} = {}) {
	let current = await program(undefined, config, false, source);
	let hasCompilerMemory = !deferMetadata;
	const screenId = Object.keys(current.compiled.memoryPlan.modules).find(
		id => id === 'screen' || id.endsWith('/screen')
	)!;
	const initial = current;
	const originalInstantiate = WebAssembly.instantiate;
	const instantiate = vi.spyOn(WebAssembly, 'instantiate');
	let resolvePending!: (source: WebAssembly.WebAssemblyInstantiatedSource) => void;
	const pending = new Promise<WebAssembly.WebAssemblyInstantiatedSource>(resolve => {
		resolvePending = resolve;
	});
	if (hold) instantiate.mockReturnValueOnce(pending as never);
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	configDirectivePlugin.setup({ store });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	const state = store.getState();
	Object.assign(state.viewport, { x: 0, y: 0, width: 640, height: 480 });
	const publishMetadata = ({
		compiledFunctions,
		compiledModules,
		projectMemoryExposuresByGroupPath,
		memoryPlan,
		memoryDefaultsByModuleId,
	}: typeof current.compiled) => {
		hasCompilerMemory = true;
		store.set('compiler.isCompiling', true);
		store.set('compiler.result', {
			...state.compiler.result,
			compiledFunctions,
			compiledModules,
			projectMemoryExposuresByGroupPath,
			memoryPlan,
			memoryDefaultsByModuleId,
		});
		store.set('compiler.isCompiling', false);
	};
	if (!deferMetadata) publishMetadata(current.compiled);
	const renderRegistry = createEditorRenderRegistry();
	const dispose = createTextureRuntimePlugin({
		getMemory: () => (hasCompilerMemory ? current.memory : null),
		getCodeBuffer: () => current.compiled.codeBuffer,
	}).setup({
		store,
		events,
		renderRegistry,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
	});
	events.dispatch('loadProject', { project: current.project });
	const gl = createFakeWebGl();
	Object.assign(gl, { drawingBufferHeight: 180 });
	const layers = renderRegistry.attachRenderLayers({ gl, palette: resolvePalette() });
	const block = state.project.activeLevel.blocks.find(block => block.name === 'screen' || block.name === 'visuals')!;
	const frame = (
		blocks: readonly FrameBlockPosition[] = state.project.activeLevel.blocks.map(codeBlock => ({
			codeBlock,
			x: codeBlock.x - state.viewport.x,
			y: codeBlock.y - state.viewport.y,
		}))
	) => {
		const buffer = current.memory.buffer;
		layers.draw('afterSprites', {
			state,
			viewport: state.viewport,
			frameTime: 0,
			prefersReducedMotion: false,
			blockPositions: { ordered: blocks, byCodeBlock: new Map(blocks.map(block => [block.codeBlock, block])) },
			memoryViews: {
				int8: new Int8Array(buffer),
				uint8: new Uint8Array(buffer),
				int16: new Int16Array(buffer),
				uint16: new Uint16Array(buffer),
				int32: new Int32Array(buffer),
				float32: new Float32Array(buffer),
				float64: new Float64Array(buffer),
			},
		});
	};
	const settle = async () => {
		for (const result of instantiate.mock.results) if (result.type === 'return') await result.value;
	};
	cleanups.push(() => {
		dispose();
		layers.destroy();
		store.dispose();
	});
	return {
		gl,
		store,
		publishMetadata: () => publishMetadata(current.compiled),
		state,
		block,
		events,
		frame,
		releaseMemory: layers.releaseMemory,
		loadPalette: layers.loadPalette,
		settle,
		dispose,
		instantiate,
		get memory() {
			return current.memory;
		},
		frameCount: () =>
			new Int32Array(current.memory.buffer)[
				current.compiled.memoryPlan.modules[screenId].memory.frames.allocationUnitAddress
			],
		editTextures: (directives: string) => {
			const code = block.code.filter(line => !line.includes('@texture'));
			code.splice(2, 0, ...directives.split('\n').filter(Boolean));
			applyCodeBlockSourceEdits(store, [{ codeBlock: block, code }]);
		},
		editConfig: (source: string) => {
			const block = state.project.activeLevel.blocks.find(block => block.name === 'config')!;
			applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['note config', ...source.split('\n'), 'noteEnd'] }]);
		},
		release: async () =>
			resolvePending(
				await originalInstantiate(new Uint8Array(initial.compiled.codeBuffer), { host: { memory: initial.memory } })
			),
		recompile: async () => {
			current = await program('0x55443322', config, true);
			events.dispatch('compilationSucceeded', { memoryRef: current.memory });
			publishMetadata(current.compiled);
		},
	};
}

it('uses the current palette for one-bit views and follows color edits without recreating GPU resources', async () => {
	const test = await setup({ config: '' });
	test.editTextures('; @textureUpload &rgba 1bit 1 1\n; @texture &rgba 32 1 1');
	const first = resolvePalette({ surface: '#203040', ink: '#c0d0e0' });
	test.loadPalette(first);
	test.frame();
	const colors = () =>
		test.gl.uniform4f.mock.calls
			.filter(call => ['u_bitZeroColor', 'u_bitOneColor'].includes((call[0] as { name: string }).name))
			.slice(-2)
			.map(call => call.slice(1));
	expect(colors()).toEqual([first.rgba.surfaceBase, first.rgba.inkBase]);
	const second = resolvePalette({ surface: '#c4c797', ink: '#28362a' });
	test.loadPalette(second);
	test.frame();
	expect(colors()).toEqual([second.rgba.surfaceBase, second.rgba.inkBase]);
	expect(test.gl.createProgram).toHaveBeenCalledOnce();
	expect(test.gl.createTexture).toHaveBeenCalledOnce();
	expect(test.instantiate).not.toHaveBeenCalled();
});

it('executes once per frame for multiple textures, uploads updated pixels, and follows block movement', async () => {
	const test = await setup();
	await test.settle();
	test.editTextures(
		'; @textureUpload &rgba rgba 1 1\n; @texture &rgba 32 1 1\n; @textureUpload &frames mono 1 1\n; @texture &frames 16 1 1'
	);
	test.frame();
	expect(test.frameCount()).toBe(1);
	expect(test.gl.createProgram).toHaveBeenCalledOnce();
	expect(test.gl.createTexture).toHaveBeenCalledTimes(2);
	expect([...(test.gl.texImage2D.mock.calls[0].at(-1) as Uint8Array)]).toEqual([17, 34, 51, 68]);
	const rect = test.gl.uniform4f.mock.calls.filter(call => (call[0] as { name: string }).name === 'u_rectangle')[0];
	test.block.x += 40;
	test.state.viewport.y += 20;
	test.frame();
	expect(test.frameCount()).toBe(2);
	expect(
		test.gl.uniform4f.mock.calls.filter(call => (call[0] as { name: string }).name === 'u_rectangle')[2].slice(1)
	).toEqual([Number(rect[1]) + 40, Number(rect[2]) - 20, 32, 32]);
	expect(test.gl.texSubImage2D).toHaveBeenCalledTimes(2);
	expect(test.instantiate).toHaveBeenCalledOnce();
});

it('uses rendered block positions for both texture placement and visibility', async () => {
	const test = await setup({ config: '' });
	const originalX = test.block.x - test.state.viewport.x;
	const originalY = test.block.y - test.state.viewport.y;
	const rectangles = () =>
		test.gl.uniform4f.mock.calls
			.filter(call => (call[0] as { name: string }).name === 'u_rectangle')
			.map(call => call.slice(1));
	test.frame();
	const [original] = rectangles();
	// Only the presentation moves even while editor-state considers the block offscreen.
	test.block.x = -10000;
	test.frame([{ codeBlock: test.block, x: originalX + 25, y: originalY - 10 }]);
	expect(rectangles()).toEqual([original, [Number(original[0]) + 25, Number(original[1]) - 10, 32, 32]]);
	// Visibility follows presentation rather than the block's logical position, in both directions.
	test.block.x = 50;
	test.frame([{ codeBlock: test.block, x: -10000, y: originalY }]);
	expect(rectangles()).toHaveLength(2);
});

it('reserves declared view space before compiler memory exists', async () => {
	const test = await setup({ deferMetadata: true });
	test.editTextures('');
	const sourceHeight = test.block.height;
	const sourceWidth = test.block.width;
	test.editTextures(
		'; @textureUpload &missing rgba 300 20\n; @texture &missing 2:4 300 20\n; @textureUpload &other mono 1 17\n; @texture &other 1 1 17'
	);
	expect(test.block.width).toBe(
		(test.block.lineNumberColumnWidth + 3 + Math.ceil(600 / test.state.viewport.vGrid)) * test.state.viewport.vGrid
	);
	expect(test.block.height).toBe(sourceHeight + 11 * test.state.viewport.hGrid);
	test.frame();
	expect(test.gl.createTexture).not.toHaveBeenCalled();
	test.editTextures('');
	expect(test.block.width).toBe(sourceWidth);
	expect(test.block.height).toBe(sourceHeight);
});

it.each([
	['2', 2, 2],
	['2:2', 2, 2],
	['2:4', 2, 4],
	['4:2', 4, 2],
	['16:32', 16, 32],
	['32:16', 32, 16],
] as const)('lays out and renders cropped views with magnification %s', async (magnification, x, y) => {
	const test = await setup({ config: '' });
	test.editTextures(
		`; @textureUpload &rgba mono 2 2\n; @texture &rgba ${magnification} 1 2 1 0\n; @texture &rgba ${magnification} 2 1 0 1`
	);
	test.frame();
	const rectangles = test.gl.uniform4f.mock.calls
		.filter(call => (call[0] as { name: string }).name === 'u_rectangle')
		.map(call => call.slice(1));
	expect(rectangles).toHaveLength(2);
	expect(rectangles[0].slice(2)).toEqual([x, 2 * y]);
	expect(rectangles[1]).toEqual([
		rectangles[0][0],
		Number(rectangles[0][1]) + (Math.ceil((2 * y) / test.state.viewport.hGrid) + 1) * test.state.viewport.hGrid,
		2 * x,
		y,
	]);
	expect(test.gl.texImage2D).toHaveBeenCalledOnce();
});

it('displays memory with execution disabled and can enable, disable, and restart the entry', async () => {
	const test = await setup({ config: '' });
	test.frame();
	expect(test.instantiate).not.toHaveBeenCalled();
	expect(test.gl.drawArrays).toHaveBeenCalledOnce();
	expect(test.frameCount()).toBe(0);
	test.editConfig(settings);
	await test.settle();
	test.frame();
	expect(test.frameCount()).toBe(1);
	test.editConfig('; @config textureRuntime.enabled false');
	test.frame();
	expect(test.frameCount()).toBe(1);
	expect(test.gl.drawArrays).toHaveBeenCalledTimes(3);
	test.editConfig(settings);
	await test.settle();
	test.frame();
	expect(test.frameCount()).toBe(2);
	expect(test.instantiate).toHaveBeenCalledTimes(2);
});

it('reuses the current instance for texture edits and releases removed or offscreen views', async () => {
	const test = await setup();
	await test.settle();
	test.frame();
	test.editTextures('; @textureUpload &rgba mono 1 1\n; @texture &rgba 16 1 1');
	test.frame();
	expect(test.instantiate).toHaveBeenCalledOnce();
	expect(test.gl.uniform4f).toHaveBeenLastCalledWith(expect.anything(), expect.any(Number), expect.any(Number), 16, 16);
	test.state.viewport.x = 100000;
	test.frame();
	expect(test.frameCount()).toBe(3);
	expect(test.gl.deleteTexture).toHaveBeenCalledOnce();
	test.state.viewport.x = 0;
	test.frame();
	expect(test.gl.createTexture).toHaveBeenCalledTimes(2);
	test.editTextures('');
	test.frame();
	expect(test.gl.deleteTexture).toHaveBeenCalledTimes(2);
});

it('executes the entry without allocating GPU resources when there are no texture views', async () => {
	const test = await setup();
	test.editTextures('');
	await test.settle();
	test.frame();
	test.frame();
	expect(test.frameCount()).toBe(2);
	expect(test.instantiate).toHaveBeenCalledOnce();
	expect(test.gl.createProgram).not.toHaveBeenCalled();
	expect(test.gl.createTexture).not.toHaveBeenCalled();
});

it('recreates released texture storage while reusing the runtime instance and GPU program', async () => {
	const test = await setup();
	await test.settle();
	test.frame();
	test.releaseMemory();
	expect(test.gl.deleteTexture).toHaveBeenCalledOnce();
	expect(test.gl.deleteProgram).not.toHaveBeenCalled();
	test.frame();
	expect(test.frameCount()).toBe(2);
	expect(test.instantiate).toHaveBeenCalledOnce();
	expect(test.gl.createTexture).toHaveBeenCalledTimes(2);
	expect(test.gl.createProgram).toHaveBeenCalledOnce();
	test.dispose();
	expect(test.gl.deleteTexture).toHaveBeenCalledTimes(2);
	expect(test.gl.deleteProgram).toHaveBeenCalledOnce();
});

it('bounds uploads against current WASM memory', async () => {
	const test = await setup();
	test.editTextures('; @textureUpload &rgba rgba 65536 1\n; @texture &rgba 1 1 1');
	test.frame();
	expect(test.gl.drawArrays).not.toHaveBeenCalled();
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @texture &rgba 16 1 1');
	test.frame();
	expect(test.gl.drawArrays).toHaveBeenCalledOnce();
});

it('keeps a pending instance through texture edits, and applies the current entry', async () => {
	const test = await setup({ hold: true });
	expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
		{ id: 'texture-runtime', message: 'Starting texture runtime...', status: 'loading' },
	]);
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @texture &rgba 16 1 1');
	test.editConfig(settings + '\n; @config textureRuntime.entry missing');
	await test.release();
	await test.settle();
	expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
	test.frame();
	expect(test.frameCount()).toBe(0);
	test.editConfig(settings);
	test.frame();
	expect(test.frameCount()).toBe(1);
	expect(test.instantiate).toHaveBeenCalledOnce();
});

it('uses replacement compiler memory and updated addresses', async () => {
	const test = await setup();
	await test.settle();
	test.frame();
	await test.recompile();
	await test.settle();
	test.frame();
	const data = test.gl.texImage2D.mock.calls.at(-1)!.at(-1) as Uint8Array;
	expect(data.buffer).toBe(test.memory.buffer);
	expect([...data]).toEqual([34, 51, 68, 85]);
});

it.each(['disabled', 'disposed'] as const)('discards a pending instance when %s', async mode => {
	const test = await setup({ hold: true });
	if (mode === 'disposed') test.dispose();
	else test.editConfig('; @config textureRuntime.enabled false');
	await test.release();
	await test.settle();
	test.frame();
	expect(test.frameCount()).toBe(0);
	expect(test.gl.drawArrays).toHaveBeenCalledTimes(mode === 'disposed' ? 0 : 1);
});

it('keeps a replacement compilation when an older instance completes later', async () => {
	const test = await setup({ hold: true });
	await test.recompile();
	await test.instantiate.mock.results.at(-1)!.value;
	test.frame();
	expect([...(test.gl.texImage2D.mock.calls.at(-1)!.at(-1) as Uint8Array)]).toEqual([34, 51, 68, 85]);
	await test.release();
	await test.settle();
	test.frame();
	expect([...(test.gl.texSubImage2D.mock.calls.at(-1)!.at(-1) as Uint8Array)]).toEqual([34, 51, 68, 85]);
});

it('stacks independent texture views without sharing or overwriting their GPU storage', async () => {
	const test = await setup();
	await test.settle();
	test.editTextures(
		'; @textureUpload &rgba rgba 1 1\n; @textureUpload &frames mono 1 1\n; @texture &rgba 32 1 1\n; @texture &frames 16 1 1'
	);
	test.frame();
	expect(test.gl.createTexture).toHaveBeenCalledTimes(2);
	const first = test.gl.uniform4f.mock.calls.filter(call => (call[0] as { name: string }).name === 'u_rectangle')[0];
	const second = test.gl.uniform4f.mock.calls.filter(call => (call[0] as { name: string }).name === 'u_rectangle')[1];
	expect(second.slice(1)).toEqual([first[1], Number(first[2]) + 32 + test.state.viewport.hGrid, 16, 16]);
	expect(test.frameCount()).toBe(1);
});

it('hides texture views and their reserved space when source is collapsed', async () => {
	const test = await setup();
	test.store.set('project.activeLevel.selectedBlock', undefined);
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @texture &rgba 512:16 1 1');
	const code = [...test.block.code];
	const rgbaIndex = code.indexOf('int rgba 0');
	const rgba = code.splice(rgbaIndex, 1)[0];
	const frames = code.splice(code.indexOf('int frames 0'), 1)[0];
	const textureIndex = code.findIndex(line => line.includes('@textureUpload'));
	code.splice(textureIndex, 0, rgba, frames, '; @hide');
	applyCodeBlockSourceEdits(test.store, [{ codeBlock: test.block, code }]);
	const sourceWidth = test.block.width;
	expect(test.block.gaps.length).toBe(0);
	test.store.set('project.activeLevel.selectedBlock', test.block);
	expect(test.block.width).toBeGreaterThan(sourceWidth);
	expect(test.block.gaps.length).toBeGreaterThan(0);

	test.store.set('project.activeLevel.selectedBlock', undefined);
	expect(test.block.displayModel.lines.at(-1)?.isPlaceholder).toBe(true);
	expect(test.block.width).toBe(sourceWidth);
	expect(test.block.gaps.length).toBe(0);
	test.frame();
	expect(test.gl.createTexture).not.toHaveBeenCalled();
});

it('resolves group exposures locally and from a qualified reference on a note', async () => {
	const test = await setup({
		config: '',
		source: `8f4e/v1
note viewer
; @pos 4 4
; @textureUpload &visuals:picture rgba 1 1
; @texture &visuals:picture 16 1 1
noteEnd
entry main
group visuals
; @pos 4 12
expose picture &screen:rgba
; @textureUpload &picture rgba 1 1
; @texture &picture 16 1 1
entry main
module screen
int rgba 0x44332211
moduleEnd
entryEnd
groupEnd
entryEnd`,
	});
	test.frame();
	expect(test.gl.createTexture).toHaveBeenCalledOnce();
	for (const call of test.gl.texImage2D.mock.calls) expect([...(call.at(-1) as Uint8Array)]).toEqual([17, 34, 51, 68]);
});

it('shares one upload across direct and pointer views, crops, and duplicate declarations', async () => {
	const test = await setup({
		config: '',
		source: `8f4e/v1
entry main
module screen
; @pos 4 4
int8u[] pixels 16 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16
int8u* pointer &pixels
; @textureUpload &pixels rgba 2 2
; @textureUpload pointer rgba 2 2
; @texture &pixels 8 2 2
; @texture pointer 16 1 1 1 1
moduleEnd
entryEnd`,
	});
	test.frame();
	expect(test.gl.createTexture).toHaveBeenCalledOnce();
	expect(test.gl.texImage2D).toHaveBeenCalledOnce();
	expect(test.gl.drawArrays).toHaveBeenCalledTimes(2);
	const sourceRects = test.gl.uniform4f.mock.calls.filter(
		call => (call[0] as { name: string }).name === 'u_sourceRectangle'
	);
	expect(sourceRects.map(call => call.slice(1))).toEqual([
		[0, 0, 2, 2],
		[1, 1, 1, 1],
	]);
	test.frame();
	expect(test.gl.texSubImage2D).toHaveBeenCalledOnce();
});

it.each(['pointer', '*address'])(
	'resolves %s after entry execution and follows double buffering',
	async addressSource => {
		const test = await setup({
			source: `8f4e/v1
note config
${settings}
noteEnd
entry main
module screen
; @pos 4 4
int first 0x44332211
int second 0x88776655
int* pointer &first
int** address &pointer
int frames 0
; @textureUpload ${addressSource} rgba 1 1
; @texture ${addressSource} 16 1 1
push &second
store &pointer
moduleEnd
entryEnd`,
		});
		await test.settle();
		test.frame();
		expect([...(test.gl.texImage2D.mock.calls[0].at(-1) as Uint8Array)]).toEqual([85, 102, 119, 136]);
		// A view may use a different pointer symbol as long as its current address matches.
		test.editTextures(`; @textureUpload &second rgba 1 1\n; @texture ${addressSource} 16 1 1`);
		test.frame();
		expect(test.gl.texSubImage2D).toHaveBeenCalledOnce();
	}
);

it('follows a changing pointer in another module without a separate display slot', async () => {
	const test = await setup({
		source: `8f4e/v1
note config
${settings}
noteEnd
entry main
module screen
; @pos 4 4
int first 0x44332211
int second 0x88776655
; @textureUpload simulation:current rgba 1 1
; @texture simulation:current 16 1 1
moduleEnd
module simulation
int& first &screen:first
int& second &screen:second
int* current first
push current
push first
equal
if
push second
store &current
else
push first
store &current
ifEnd
moduleEnd
entryEnd`,
	});
	await test.settle();

	for (const pixel of [
		[85, 102, 119, 136],
		[17, 34, 51, 68],
		[85, 102, 119, 136],
	]) {
		test.frame();
		const upload = test.gl.texImage2D.mock.calls.at(-1) ?? test.gl.texSubImage2D.mock.calls.at(-1);
		expect(upload?.at(-1)).toEqual(Uint8Array.from(pixel));
		test.gl.texImage2D.mockClear();
		test.gl.texSubImage2D.mockClear();
	}
});

it('rejects conflicting uploads at an address and recovers after the conflict is removed', async () => {
	const test = await setup({ config: '' });
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @textureUpload &rgba mono 1 1\n; @texture &rgba 16 1 1');
	test.frame();
	test.frame();
	expect(test.gl.drawArrays).not.toHaveBeenCalled();
	expect(test.state.console.logs.filter(log => log.message.includes('Conflicting @textureUpload'))).toHaveLength(1);
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @texture &rgba 16 1 1');
	test.frame();
	expect(test.gl.drawArrays).toHaveBeenCalledOnce();
});

it('uses uploads from unopened groups for views in the enclosing project', async () => {
	const test = await setup({
		config: '',
		source: `8f4e/v1
note viewer
; @pos 4 4
; @texture &visuals:picture 16 1 1
noteEnd
entry main
group visuals
expose picture &screen:rgba
entry main
module screen
int rgba 0x44332211
; @textureUpload &rgba rgba 1 1
moduleEnd
entryEnd
groupEnd
entryEnd`,
	});
	test.frame();
	expect(test.gl.texImage2D).toHaveBeenCalledOnce();
	expect(test.gl.drawArrays).toHaveBeenCalledOnce();
});

it('omits views without an upload or with out-of-bounds crops', async () => {
	const test = await setup({ config: '' });
	test.editTextures('; @textureUpload &rgba rgba 1 1\n; @texture &rgba 16 1 1 1 0\n; @texture &frames 16 1 1');
	test.frame();
	expect(test.gl.createTexture).not.toHaveBeenCalled();
});

it('reserves pointer view geometry before compilation and binds it on completion', async () => {
	const test = await setup({
		config: '',
		deferMetadata: true,
		source: `8f4e/v1
entry main
module screen
int8u[] rgba 4
; @textureUpload &rgba rgba 1 1
moduleEnd
module viewer
; @pos 4 4
int8u* pixels &screen:rgba
; @texture pixels 16 1 1
moduleEnd
entryEnd`,
	});
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'viewer')!;
	expect(block.gaps.find(gap => gap.displayRow === 3)?.heightInRows).toBe(1);
	const height = block.height;
	test.frame();
	expect(test.gl.drawArrays).not.toHaveBeenCalled();
	test.publishMetadata();
	test.frame();
	expect(block.height).toBe(height);
	expect(test.gl.drawArrays).toHaveBeenCalledOnce();
});

it('keeps view layout fixed when a pointer selects differently sized uploads', async () => {
	const test = await setup({
		config: '',
		source: `8f4e/v1
entry main
module screen
; @pos 4 4
int8u[] first 8
int8u[] second 8
int8u* pixels &first
; @textureUpload &first mono 2 4
; @textureUpload &second rgba 2 1
; @texture pixels 8 2 4
; @texture pixels 8 2 1
moduleEnd
entryEnd`,
	});
	test.frame();
	const originalHeight = test.block.height;
	const originalWidth = test.block.width;
	const layoutChanged = vi.fn();
	test.events.on('codeBlockLayoutsChanged', layoutChanged);
	const memory = test.state.compiler.result.memoryPlan.modules.screen.memory;
	new Int32Array(test.memory.buffer)[memory.pixels.allocationUnitAddress] = memory.second.byteAddress;
	test.frame();
	expect(test.block.height).toBe(originalHeight);
	expect(test.block.width).toBe(originalWidth);
	expect(layoutChanged).not.toHaveBeenCalled();
	expect(test.gl.drawArrays).toHaveBeenCalledTimes(3);
	expect(test.gl.uniform4f).toHaveBeenLastCalledWith(expect.anything(), expect.any(Number), expect.any(Number), 16, 8);
	expect(test.gl.texImage2D).toHaveBeenCalledTimes(2);
	expect(test.gl.deleteTexture).toHaveBeenCalledOnce();
});
