import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { createLazyPluginLoaderPlugin } from '@8f4e/editor-plugin-lazy-loader';
import initState, { setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { createEditorRenderRegistry, type DrawContext, type GlyphIds, type MemoryViews } from '@8f4e/web-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { createLazyPluginRegistry } from './lazy-plugins';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

it.each([
	['watch', 'stack'],
	['w', 's'],
])(
	'lazily loads @%s and @%s on group navigation and draws them after existing renderRegistry',
	async (watch, stack) => {
		const project = parseProjectSource(`8f4e/v1
entry main
group nested
entry main
module audio
int value 7 ; @${watch}
push 3 ; @${stack}
drop
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const compiled = await compileProject(project, { includeStackAnalysis: true });
		const { minPages, maxPages } = compiled.memoryImportLimits;
		const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
		(instance.exports.initDefaults as CallableFunction)();
		const memoryViews: MemoryViews = {
			int8: new Int8Array(memory.buffer),
			uint8: new Uint8Array(memory.buffer),
			int16: new Int16Array(memory.buffer),
			uint16: new Uint16Array(memory.buffer),
			int32: new Int32Array(memory.buffer),
			float32: new Float32Array(memory.buffer),
			float64: new Float64Array(memory.buffer),
		};
		const emitter = new EventEmitter();
		const events = {
			on: emitter.on.bind(emitter),
			off: emitter.off.bind(emitter),
			dispatch: emitter.emit.bind(emitter),
		};
		const store = initState(events, { callbacks: {} });
		setGridSize(store.getState(), events, TEST_GRID_SIZE);
		const state = store.getState();
		const renderRegistry = createEditorRenderRegistry();
		const drawn: string[] = [];
		const removeFirstDrawer = renderRegistry.registerCodeBlockDrawer(() => drawn.push('first'));
		let finishLoading!: () => void;
		const pending = new Promise<void>(resolve => {
			finishLoading = resolve;
		});
		const entries = createLazyPluginRegistry({
			getProjectId: () => 'test-project',
			inputTarget: new EventTarget() as HTMLElement,
			prefersReducedMotion: () => true,
			navigator: {} as Navigator,
			writeMemory: () => {},
			getMemory: () => memory,
			getCodeBuffer: () => compiled.codeBuffer,
			getAssertionSites: () => undefined,
		}).map(entry => ({ ...entry, load: vi.fn(() => pending.then(entry.load)) }));
		const disposeLoader = createLazyPluginLoaderPlugin(entries).setup({
			store,
			events,
			menus: store.menus,
			layout: store.layout,
			loading: store.loading,
			renderRegistry,
		});
		cleanups.push(() => {
			finishLoading();
			disposeLoader();
			removeFirstDrawer();
			store.dispose();
		});
		events.dispatch('loadProject', { project });
		store.set('compiler.result', {
			...compiled,
			inputRevision: state.compilerInputRevision,
			memoryGeneration: 1,
		});
		await Promise.resolve();
		for (const entry of entries) expect(entry.load).not.toHaveBeenCalled();
		const group = state.project.activeLevel.blocks.find(block => block.name === 'nested')!;
		events.dispatch('openProjectGroup', { codeBlock: group });
		await vi.waitFor(() =>
			expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual(['watch', 'stack'])
		);
		const codeBlock = state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
		const draw = {
			startGroup: () => {},
			endGroup: () => {},
			drawFill: () => {},
			drawSprite: () => {},
			drawGlyphs: (_x: number, _y: number, glyphs: GlyphIds) => drawn.push(String.fromCharCode(...glyphs)),
			drawNumericText: (_x: number, _y: number, text: string) => drawn.push(text),
		} as unknown as DrawContext;
		const render = () => {
			drawn.length = 0;
			const context = { draw, state, codeBlock, memoryViews };
			renderRegistry.drawCodeBlock(context);
			return drawn;
		};
		expect(render()).toEqual(['first']);
		finishLoading();
		await vi.waitFor(() => {
			expect(render().slice(1).sort()).toEqual(['3', '7']);
			expect(drawn[0]).toBe('first');
		});
		events.dispatch('goToRootProjectGroup');
		events.dispatch('openProjectGroup', { codeBlock: group });
		await Promise.resolve();
		for (const entry of entries.filter(entry => ['watch', 'stack'].includes(entry.id)))
			expect(entry.load).toHaveBeenCalledOnce();
		disposeLoader();
		expect(render()).toEqual(['first']);
	}
);
