import { createMemoryViewManager, type EditorPlugin } from '@8f4e/editor-core';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import type { EditorCodeBlock, EditorMode } from '@8f4e/editor-state-types';
import type { MemoryViews } from '@8f4e/web-ui';
import { onTestFinished } from 'vitest';
import { type CompiledTestProject, compileTestProject } from './compile.js';
import { createDrawContextMock, type DrawContextMock } from './drawing.js';
import { createPluginTestHarness } from './index.js';

interface CompiledTestProgram extends CompiledTestProject {
	memory: WebAssembly.Memory;
	memoryViews: MemoryViews;
	/** Executes one cycle of the compiled project. */
	runCycle(): void;
}

/** Compiles a project and initializes the shared memory used by its Wasm program. */
export async function compileTestProgram(source: readonly string[] | string): Promise<CompiledTestProgram> {
	const fixture = await compileTestProject(source);
	const { codeBuffer, memoryImportLimits } = fixture.compiled;
	const memory = new WebAssembly.Memory({
		initial: memoryImportLimits.minPages,
		maximum: memoryImportLimits.maxPages,
		shared: true,
	});
	const { instance } = await WebAssembly.instantiate(new Uint8Array(codeBuffer), { host: { memory } });
	const { initDefaults, main } = instance.exports;
	if (typeof initDefaults !== 'function' || typeof main !== 'function') {
		throw new Error('Compiled test program is missing initDefaults or main');
	}
	initDefaults();
	const { memoryViews } = createMemoryViewManager(memory);
	return { ...fixture, memory, memoryViews, runCycle: () => main() };
}

/** Insert test blocks through the editor's source preparation without compiling their source. */
export function setupSourceBlocksTest(code: string[], ...additionalCode: string[][]) {
	const { state, store, dispose } = createPluginTestHarness();
	onTestFinished(dispose);
	const targetLevel = state.project.rootLevel;
	const { insertedBlocks } = store.projectTransactions.apply({
		inserts: [code, ...additionalCode].map(code => ({ targetLevel, source: { code } })),
	});
	return { state, block: insertedBlocks[0], blocks: insertedBlocks };
}

interface CompiledBlockTestOptions {
	blockName: string;
	plugin?: EditorPlugin | ((fixture: Omit<CompiledTestProgram, 'project'>) => EditorPlugin);
	mode?: EditorMode;
	/** Pass the test context's hook when using Vitest concurrent tests. */
	onTestFinished?: (cleanup: () => void) => void;
}

export interface CompiledBlockTest
	extends ReturnType<typeof createPluginTestHarness>,
		Omit<CompiledTestProgram, 'project'> {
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
	const { project, ...program } = await compileTestProgram(source);
	const { memoryViews } = program;
	harness = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	const { events, store, state, renderRegistry, install, publishCompileResult } = harness;
	const modeEvent = mode === 'edit' ? 'enterEditMode' : 'exitToViewMode';
	events.dispatch(modeEvent);
	const uninstall = plugin ? install(typeof plugin === 'function' ? plugin(program) : plugin) : () => {};
	events.dispatch('loadProject', { project });
	publishCompileResult(program.compiled, state.compilerInputRevision);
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
