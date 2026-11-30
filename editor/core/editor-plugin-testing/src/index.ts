import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { createMemoryViewManager, type EditorPlugin } from '@8f4e/editor-core';
import { createHeadlessEditorServices } from '@8f4e/editor-core/testing';
import { applyCodeBlockSourceEdits, projectCompilerResult, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock, EditorMode, GridSize, State } from '@8f4e/editor-state-types';
import type { MemoryViews } from '@8f4e/web-ui';
import { onTestFinished } from 'vitest';
import { createDrawContextMock, type DrawContextMock } from './drawing.js';

/** Creates real plugin services without starting the editor frame loop or loading a project. */
export function createPluginTestHarness(
	callbacks: State['callbacks'] = {},
	{ gridSize = TEST_GRID_SIZE }: { gridSize?: GridSize | null } = {}
) {
	const { context, dispatchAsync, dispose: disposeServices } = createHeadlessEditorServices({ callbacks });
	const { store, events, renderRegistry } = context;
	const state = store.getState();
	if (gridSize) setGridSize(state, events, gridSize);
	const cleanups = new Set([disposeServices]);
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
		store.set('compiler.result', projectCompilerResult(result, state.compilerInputRevision));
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

	return { store, state, events, dispatchAsync, renderRegistry, install, publishCompileResult, dispose };
}

interface CompiledTestProject {
	project: ReturnType<typeof parseProjectSource>;
	compiled: Awaited<ReturnType<typeof compileProject>>;
	memory: WebAssembly.Memory;
	instance: WebAssembly.Instance;
	memoryViews: MemoryViews;
}

/** Compiles project source (or wraps bare blocks in a main entry) and initializes real Wasm memory. */
export async function compileTestProject(source: readonly string[] | string): Promise<CompiledTestProject> {
	const lines = typeof source === 'string' ? source.split('\n') : source;
	const text = lines[0]?.trim() === '8f4e/v1' ? lines : ['8f4e/v1', 'entry main', ...lines, 'entryEnd'];
	const project = parseProjectSource(text.join('\n'));
	const compiled = await compileProject(project, { includeStackAnalysis: true });
	const { minPages, maxPages } = compiled.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
	const { initDefaults } = instance.exports;
	if (typeof initDefaults !== 'function') throw new Error('Compiled test project is missing initDefaults');
	initDefaults();
	const { memoryViews } = createMemoryViewManager(memory);
	return { project, compiled, memory, instance, memoryViews };
}

interface CompiledBlockTestOptions {
	blockName: string;
	plugin?: EditorPlugin | ((fixture: Omit<CompiledTestProject, 'project'>) => EditorPlugin);
	mode?: EditorMode;
	/** Pass the test context's hook when using Vitest concurrent tests. */
	onTestFinished?: (cleanup: () => void) => void;
}

export interface CompiledBlockTest
	extends ReturnType<typeof createPluginTestHarness>,
		Omit<CompiledTestProject, 'project'> {
	block: EditorCodeBlock;
	draw: DrawContextMock;
	uninstall: () => void;
	render(): void;
	update(code: string[]): void;
}

/** Sets up a compiled block with an optional eager plugin and registers cleanup for the current Vitest test. */
export async function setupCompiledBlockTest(
	source: readonly string[] | string,
	{ blockName, plugin, mode = 'edit', onTestFinished: registerCleanup = onTestFinished }: CompiledBlockTestOptions
): Promise<CompiledBlockTest> {
	let harness: ReturnType<typeof createPluginTestHarness> | undefined;
	registerCleanup(() => harness?.dispose());
	const { project, ...program } = await compileTestProject(source);
	const { memoryViews } = program;
	harness = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	const { events, store, state, renderRegistry, install, publishCompileResult } = harness;
	const modeEvent = mode === 'edit' ? 'enterEditMode' : 'exitToViewMode';
	events.dispatch(modeEvent);
	const uninstall = plugin ? install(typeof plugin === 'function' ? plugin(program) : plugin) : () => {};
	events.dispatch('loadProject', { project });
	publishCompileResult(program.compiled);
	// Loading a project can reset the mode, so reapply the test's requested mode.
	events.dispatch(modeEvent);
	const block = state.project.activeLevel.blocks.find(block => block.name === blockName);
	if (!block) throw new Error(`No block named ${blockName} in the active test project level`);
	const draw = createDrawContextMock();
	return {
		...harness,
		block,
		draw,
		...program,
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
