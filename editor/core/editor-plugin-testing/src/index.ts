import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { createEditorEventDispatcher, createMemoryViewManager, type EditorPlugin } from '@8f4e/editor-core';
import initializeEditorState, { applyCodeBlockSourceEdits, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock, EditorMode, EventDispatcher, State } from '@8f4e/editor-state-types';
import { createEditorRenderRegistry, DrawContext, type MemoryViews } from '@8f4e/web-ui';
import { type Mock, onTestFinished, vi } from 'vitest';

/** Creates real plugin services without starting the editor frame loop or loading a project. */
export function createPluginTestHarness(callbacks: State['callbacks'] = {}) {
	const dispatcher = createEditorEventDispatcher();
	const events: EventDispatcher = dispatcher;
	const store = initializeEditorState(events, { callbacks });
	const state = store.getState();
	setGridSize(state, events, TEST_GRID_SIZE);
	const renderRegistry = createEditorRenderRegistry();
	const context = { store, events, menus: store.menus, layout: store.layout, loading: store.loading, renderRegistry };
	const cleanups = new Set([dispatcher.dispose, store.dispose]);
	let disposed = false;

	/** Installs a plugin now and returns an idempotent disposer for that installation alone. */
	function install(plugin: EditorPlugin): () => void {
		if (disposed) throw new Error('Cannot install a plugin in a disposed test harness');
		const uninstall = plugin.setup(context);
		const cleanup = () => {
			if (cleanups.delete(cleanup)) uninstall();
		};
		cleanups.add(cleanup);
		return cleanup;
	}

	/** Publishes metadata for the loaded source without running the compiler plugin. */
	function publishCompileResult(result: Omit<State['compiler']['result'], 'inputRevision'>): void {
		const {
			compiledModules,
			compiledFunctions,
			memoryPlan,
			memoryDefaultsByModuleId,
			projectMemoryExposuresByGroupPath,
		} = result;
		store.set('compiler.result', {
			inputRevision: state.compilerInputRevision,
			compiledModules,
			compiledFunctions,
			memoryPlan,
			memoryDefaultsByModuleId,
			projectMemoryExposuresByGroupPath,
		});
	}

	/** Uninstalls the plugins in reverse order before releasing the state and event services. */
	function dispose(): void {
		if (disposed) return;
		disposed = true;
		const errors: unknown[] = [];
		for (const cleanup of [...cleanups].reverse()) {
			try {
				cleanup();
			} catch (error) {
				errors.push(error);
			}
		}
		cleanups.clear();
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new AggregateError(errors, 'Plugin test teardown failed');
	}

	return { store, state, events, renderRegistry, install, publishCompileResult, dispose };
}

interface CompiledTestProject {
	project: ReturnType<typeof parseProjectSource>;
	compiled: Awaited<ReturnType<typeof compileProject>>;
	memoryViews: MemoryViews;
}

/** Compiles project source (or wraps bare blocks in a main entry) and initializes real Wasm memory. */
export async function compileTestProject(source: readonly string[]): Promise<CompiledTestProject> {
	const text =
		source[0] === '8f4e/v1' ? source.join('\n') : ['8f4e/v1', 'entry main', ...source, 'entryEnd'].join('\n');
	const project = parseProjectSource(text);
	const compiled = await compileProject(project, { includeStackAnalysis: true });
	const { minPages, maxPages } = compiled.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
	const { initDefaults } = instance.exports;
	if (typeof initDefaults !== 'function') throw new Error('Compiled test project is missing initDefaults');
	initDefaults();
	const { memoryViews } = createMemoryViewManager(memory);
	return { project, compiled, memoryViews };
}

/** Creates fresh empty memory views for drawer unit tests, with explicitly supplied samples if needed. */
export function createTestMemoryViews(overrides: Partial<MemoryViews> = {}): MemoryViews {
	return { ...createMemoryViewManager(new ArrayBuffer(0)).memoryViews, ...overrides };
}

type RecordedDrawMethod =
	| 'startGroup'
	| 'endGroup'
	| 'drawSprite'
	| 'drawFill'
	| 'drawGlyphs'
	| 'drawNumericText'
	| 'drawResolvedText';

type DrawContextMock = DrawContext & { [Method in RecordedDrawMethod]: Mock<DrawContext[Method]> } & {
	clear(): void;
};

/** Records draw calls with Vitest spies without drawing pixels or rewriting coordinates. */
export function createDrawContextMock(): DrawContextMock {
	const calls = {
		startGroup: vi.fn<DrawContext['startGroup']>(),
		endGroup: vi.fn<DrawContext['endGroup']>(),
		drawSprite: vi.fn<DrawContext['drawSprite']>(),
		drawFill: vi.fn<DrawContext['drawFill']>(),
		drawGlyphs: vi.fn<DrawContext['drawGlyphs']>(),
		drawNumericText: vi.fn<DrawContext['drawNumericText']>(),
		drawResolvedText: vi.fn<DrawContext['drawResolvedText']>(),
	};
	return Object.assign(new DrawContext({ drawSprite: calls.drawSprite }, TEST_GRID_SIZE.vGrid), calls, {
		clear() {
			for (const call of Object.values(calls)) call.mockClear();
		},
	});
}

interface CompiledBlockTestOptions {
	blockName: string;
	plugin?: EditorPlugin | ((fixture: { memoryViews: MemoryViews }) => EditorPlugin);
	mode?: EditorMode;
	/** Pass the test context's hook when using Vitest concurrent tests. */
	onTestFinished?: (cleanup: () => void) => void;
}

interface CompiledBlockTest extends ReturnType<typeof createPluginTestHarness>, Omit<CompiledTestProject, 'project'> {
	block: EditorCodeBlock;
	draw: DrawContextMock;
	uninstall: () => void;
	render(): void;
	update(code: string[]): void;
}

/** Sets up a compiled block with an optional eager plugin and registers cleanup for the current Vitest test. */
export async function setupCompiledBlockTest(
	source: readonly string[],
	{ blockName, plugin, mode = 'edit', onTestFinished: registerCleanup = onTestFinished }: CompiledBlockTestOptions
): Promise<CompiledBlockTest> {
	let harness: ReturnType<typeof createPluginTestHarness> | undefined;
	registerCleanup(() => harness?.dispose());
	const { project, compiled, memoryViews } = await compileTestProject(source);
	harness = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	const { events, store, state, renderRegistry, install, publishCompileResult } = harness;
	const modeEvent = mode === 'edit' ? 'enterEditMode' : 'exitToViewMode';
	events.dispatch(modeEvent);
	const uninstall = plugin ? install(typeof plugin === 'function' ? plugin({ memoryViews }) : plugin) : () => {};
	events.dispatch('loadProject', { project });
	publishCompileResult(compiled);
	// Loading a project can reset the mode, so reapply the test's requested mode.
	events.dispatch(modeEvent);
	const block = state.project.activeLevel.blocks.find(block => block.name === blockName);
	if (!block) throw new Error(`No block named ${blockName} in the active test project level`);
	const draw = createDrawContextMock();
	return {
		...harness,
		block,
		draw,
		memoryViews,
		compiled,
		uninstall,
		render() {
			draw.clear();
			renderRegistry.drawCodeBlock({ draw, state, codeBlock: block, memoryViews });
		},
		update(code: string[]) {
			applyCodeBlockSourceEdits(store, [{ codeBlock: block, code }]);
		},
	};
}
