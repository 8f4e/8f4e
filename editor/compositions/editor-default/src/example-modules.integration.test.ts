import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import sources from 'virtual:8f4e-sources/example-modules';
import { createExampleModulesPlugin } from '@8f4e/editor-plugin-example-modules';
import initState, { EMPTY_DEFAULT_PROJECT, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { createEditorRenderRegistry } from '@8f4e/web-ui';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultEditorPlugins } from './index';

const require = createRequire(import.meta.url);

describe('bundled example module sources', () => {
	it.each(['envelopes/adrEnvelope', 'lookup-tables/sineLookupTable'])(
		'discovers and loads exact source text for %s',
		async id => {
			const source = await readFile(require.resolve(`@8f4e/examples/modules/${id}.8f4em`), 'utf8');
			await expect(sources.get(id)!()).resolves.toBe(source);
		}
	);
});

it('undoes and redoes a built-in module import as one composition action', async () => {
	const browserWindow = { navigator: {}, matchMedia: () => ({ matches: false }) };
	const canvas = Object.assign(new EventTarget(), {
		ownerDocument: { defaultView: browserWindow },
	}) as HTMLCanvasElement;
	const storage = { getItem: () => null, setItem: () => {} };
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	const renderRegistry = createEditorRenderRegistry();
	const disposers: Array<() => void> = [];
	const moduleSources = new Map([
		['audio/target', async () => '8f4e/v1\nentry main\nmodule target\n; @public\nuse dep\nmoduleEnd\nentryEnd'],
		['constants/dep', async () => '8f4e/v1\nconstants dep\n; @public\nconst VALUE 1\nconstantsEnd'],
	]);

	try {
		const plugins = [
			...createDefaultEditorPlugins({
				canvas,
				storage: storage as Storage,
				storageKey: 'example-modules',
				renderFrame: () => {},
				getMemory: () => null,
				writeMemory: () => {},
				getCodeBuffer: () => new Uint8Array(),
				getAssertionSites: () => undefined,
			}),
			createExampleModulesPlugin({ sources: moduleSources }),
		];
		for (const plugin of plugins) {
			disposers.push(
				plugin.setup({
					store,
					events,
					menus: store.menus,
					layout: store.layout,
					loading: store.loading,
					renderRegistry,
				})
			);
		}
		events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
		setGridSize(store.getState(), events, TEST_GRID_SIZE);
		events.dispatch('enterEditMode');
		events.dispatch('addExampleModule', { slug: 'target', x: 100, y: 112 });
		await vi.waitFor(() =>
			expect(store.getState().project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep'])
		);

		events.dispatch('undo');
		await vi.waitFor(() =>
			expect(store.getState().project.activeLevel.blocks.map(block => block.name)).toEqual(['env'])
		);
		events.dispatch('redo');
		await vi.waitFor(() =>
			expect(store.getState().project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep'])
		);
	} finally {
		while (disposers.length) disposers.pop()!();
		store.dispose();
	}
});
