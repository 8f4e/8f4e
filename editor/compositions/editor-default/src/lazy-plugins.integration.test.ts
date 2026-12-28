import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/compiler';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { createLazyPluginLoaderPlugin } from '@8f4e/editor-plugin-lazy-loader';
import { createSessionPersistencePlugin } from '@8f4e/editor-plugin-session-persistence';
import initState, { EMPTY_DEFAULT_PROJECT, resolveConfigValue, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { createEditorRenderRegistry } from '@8f4e/web-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { createLazyPluginRegistry } from './lazy-plugins';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.unstubAllGlobals();
});

function restoreSession(directive: string, nested = false) {
	const project = parseProjectSource(
		[
			'8f4e/v1',
			'entry main',
			...(nested ? ['group outer', 'entry main', 'group inner', 'entry main'] : []),
			'module audio',
			'int[] points 4',
			'int value 0',
			'float left 0',
			'float right 0',
			'int[] notes 8',
			'int pressed 0',
			`; @${directive}`,
			'moduleEnd',
			...(nested ? ['entryEnd', 'groupEnd', 'entryEnd', 'groupEnd'] : []),
			'entryEnd',
		].join('\n')
	);
	const storage = { getItem: () => JSON.stringify(project), setItem: vi.fn() };
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	configDirectivePlugin.setup({ store });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	const context = {
		store,
		events,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
		renderRegistry: createEditorRenderRegistry(),
	};
	const session = createSessionPersistencePlugin({
		storage,
		storageKey: 'session',
		restoreOnStartup: true,
	});
	const disposeSession = session.setup(context);
	const entries = createLazyPluginRegistry({
		getProjectId: session.getProjectId,
		inputTarget: new EventTarget() as HTMLElement,
		prefersReducedMotion: () => true,
		navigator: {} as Navigator,
		writeMemory: () => {},
		getMemory: () => null,
		getCodeBuffer: () => new Uint8Array(),
		getAssertionSites: () => undefined,
	}).map(entry => ({
		...entry,
		load: vi.fn(entry.load),
	}));
	const disposeLoader = createLazyPluginLoaderPlugin(entries).setup(context);
	cleanups.push(() => {
		disposeLoader();
		disposeSession();
		store.dispose();
	});
	events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
	for (const entry of entries) expect(entry.load).not.toHaveBeenCalled();
	events.dispatch('prepareInitialProject');
	const state = store.getState();
	const outer = state.project.activeLevel.blocks.find(block => block.name === 'outer');
	const inner = outer?.childLevel?.blocks.find(block => block.name === 'inner');
	const blocks = inner?.childLevel?.blocks ?? state.project.activeLevel.blocks;
	const block = blocks.find(block => block.name === 'audio')!;
	return { block, entries, state, events, outer, inner };
}

it.each([
	['plot &points 4', 'plot', 8],
	['scope value 30 0 100', 'scope', 8],
	['wave &points 4', 'wave', 2],
	['wave2 &points 4', 'wave', 4],
	['wave4 &points 4', 'wave', 8],
	['meter &value', 'meter', 1],
	['bars &points 4', 'bars', 8],
	['piano &notes &pressed 48', 'piano', 6],
	['slider &value 0 100 1', 'slider', 2],
	['crossfade &left &right', 'crossfade', 2],
] as const)('loads %s after session restoration and refreshes its layout', async (directive, plugin, rows) => {
	const { block, entries } = restoreSession(directive);
	await vi.waitFor(() => expect(block.gaps.find(gap => gap.displayRow === 7)?.heightInRows).toBe(rows));
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual([plugin]);
});

it('loads embedded data independently and defers the hex editor until its group is visible', async () => {
	const { block, entries, state, events, outer, inner } = restoreSession(
		'config bin.kick AQIDBA==\n; @hex bin.kick',
		true
	);
	const storage = entries.find(entry => entry.id === 'bin-config')!;
	const hex = entries.find(entry => entry.id === 'hex-editor')!;
	await vi.waitFor(() =>
		expect(resolveConfigValue(state, 'outer/inner', 'bin.kick')).toEqual(Uint8Array.of(1, 2, 3, 4))
	);
	expect(storage.load).toHaveBeenCalledOnce();
	expect(hex.load).not.toHaveBeenCalled();
	events.dispatch('openProjectGroup', { codeBlock: outer });
	events.dispatch('openProjectGroup', { codeBlock: inner });
	await vi.waitFor(() => expect(block.gaps.find(gap => gap.displayRow === 8)?.heightInRows).toBe(8));
	expect(hex.load).toHaveBeenCalledOnce();
});

it('loads a visible hex editor and its config schema regardless of load order', async () => {
	const { block, entries } = restoreSession('config bin.kick AQIDBA==\n; @hex bin.kick');
	await vi.waitFor(() => expect(block.gaps.find(gap => gap.displayRow === 8)?.heightInRows).toBe(8));
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual([
		'hex-editor',
		'bin-config',
	]);
});

it('loads config-to-memory-binder bindings in unopened groups independently of the hex editor', async () => {
	const { entries, state } = restoreSession('config bin.kick AQIDBA==\n; @bind bin.kick &points', true);
	await vi.waitFor(() =>
		expect(resolveConfigValue(state, 'outer/inner', 'bin.kick')).toEqual(Uint8Array.of(1, 2, 3, 4))
	);
	await vi.waitFor(() =>
		expect(entries.find(entry => entry.id === 'config-to-memory-binder')!.load).toHaveBeenCalledOnce()
	);
	expect(entries.find(entry => entry.id === 'hex-editor')!.load).not.toHaveBeenCalled();
});

it('loads scope to report unsupported rates when entering a group', async () => {
	const { block, entries, state, events, outer, inner } = restoreSession('scope value 500', true);
	const scope = entries.find(entry => entry.id === 'scope')!;
	expect(scope.load).not.toHaveBeenCalled();
	events.dispatch('openProjectGroup', { codeBlock: outer });
	events.dispatch('openProjectGroup', { codeBlock: inner });
	await vi.waitFor(() =>
		expect(state.codeErrors.scope).toEqual([
			{
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				lineNumber: 7,
				message: '@scope: sample rate must not exceed 250 Hz.',
			},
		])
	);
	expect(scope.load).toHaveBeenCalledOnce();
	expect(block.gaps.length).toBe(0);
});

it('loads MIDI from restored raw configuration and registers its schema', async () => {
	const { state, entries } = restoreSession(
		'config midi.inputs.keys.port 0\n; @config midi.inputs.keys.callback onMidi'
	);
	await vi.waitFor(() => expect(state.info.midi).toEqual({}));
	expect(state.editorConfig.midi).toEqual({ inputs: { keys: { port: 0, callback: 'onMidi' } } });
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual(['midi-input']);
});

it.each([false, true])('loads keyboard input from restored raw configuration in unopened groups=%s', async nested => {
	const { state, entries } = restoreSession('config keyboard.keyCodeMemory audio:value', nested);
	await vi.waitFor(() => expect(state.editorConfig.keyboard).toEqual({ keyCodeMemory: 'audio:value' }));
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual(['keyboard-memory']);
});

it('loads MIDI from unopened groups while deferring plot until its project level is visited', async () => {
	const { block, entries, state, events, outer, inner } = restoreSession(
		'plot &points 4\n; @config midi.inputs.keys.port 0\n; @config midi.inputs.keys.callback onMidi',
		true
	);
	await vi.waitFor(() => expect(state.info.midi).toEqual({}));
	const plot = entries.find(entry => entry.id === 'plot')!;
	expect(plot.load).not.toHaveBeenCalled();
	events.dispatch('openProjectGroup', { codeBlock: outer });
	await Promise.resolve();
	expect(plot.load).not.toHaveBeenCalled();
	events.dispatch('openProjectGroup', { codeBlock: inner });
	await vi.waitFor(() => expect(block.gaps.find(gap => gap.displayRow === 7)?.heightInRows).toBe(8));
	events.dispatch('goToRootProjectGroup');
	events.dispatch('openProjectGroup', { codeBlock: outer });
	events.dispatch('openProjectGroup', { codeBlock: inner });
	await Promise.resolve();
	expect(plot.load).toHaveBeenCalledOnce();
});

it.each([false, true])(
	'loads URL assets from a restored session (nested=%s) and announces their size as compiler input',
	async nested => {
		const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4, 5, 6])));
		vi.stubGlobal('fetch', fetch);
		vi.stubGlobal('caches', undefined);
		const { state, entries, inner } = restoreSession(
			'loadUrl bin.sound https://example.com/lazy.pcm\n; @size bin.sound ASSET_SOUND_SIZE\n; @bind bin.sound &audio:points',
			nested
		);
		const revision = state.compilerInputRevision;
		await vi.waitFor(() =>
			expect(
				(nested ? inner!.childLevel! : state.project.rootLevel).blocks.find(block => block.name === 'env')?.code
			).toContain('const ASSET_SOUND_SIZE 6')
		);
		expect(state.compilerInputRevision).toBeGreaterThan(revision);
		expect(state.project.activeLevel).toBe(state.project.rootLevel);
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		expect(fetch).toHaveBeenCalledExactlyOnceWith('https://example.com/lazy.pcm', { signal: expect.any(AbortSignal) });
		expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual([
			'bin-config',
			'config-to-memory-binder',
			'url-loader',
			'config-size',
		]);
	}
);

it('activates only the local file loader and binary schema for a local reference in an unopened group', async () => {
	const { state, entries } = restoreSession('loadLocal bin.kick drums/kick.pcm', true);
	await vi.waitFor(() =>
		expect(state.loadingIndicators).toContainEqual(
			expect.objectContaining({ id: 'plugin:local-file-loader', status: 'done' })
		)
	);
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual([
		'bin-config',
		'local-file-loader',
	]);
});

it('registers URL loader configuration in an unopened group even before it contains a load', async () => {
	const fetch = vi.fn();
	vi.stubGlobal('fetch', fetch);
	const { state, entries } = restoreSession('config loadUrl.baseUrl https://example.com/samples', true);
	await vi.waitFor(() =>
		expect(resolveConfigValue(state, 'outer/inner', 'loadUrl.baseUrl')).toBe('https://example.com/samples')
	);
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual(['url-loader']);
	expect(fetch).not.toHaveBeenCalled();
});

it.each([
	['raw configuration', 'config textureRuntime.enabled true', { enabled: true }],
	['a texture directive', 'texture &points 2 2 2', undefined],
	['an upload directive', 'textureUpload &points mono 2 2', undefined],
] as const)('loads the texture runtime from %s in an unopened group', async (_label, directive, config) => {
	const { state, entries } = restoreSession(directive, true);
	await vi.waitFor(() =>
		expect(state.loadingIndicators).toContainEqual(
			expect.objectContaining({ id: 'plugin:texture-runtime', status: 'done' })
		)
	);
	expect(state.editorConfig.textureRuntime).toEqual(config);
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	expect(entries.filter(entry => entry.load.mock.calls.length).map(entry => entry.id)).toEqual(['texture-runtime']);
	expect(entries.find(entry => entry.id === 'texture-runtime')!.load).toHaveBeenCalledOnce();
});
