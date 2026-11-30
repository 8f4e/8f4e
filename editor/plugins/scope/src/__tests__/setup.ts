import { compileProject } from '@8f4e/compiler';
import { createMemoryViewManager } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { createDrawContextMock } from '@8f4e/editor-plugin-testing/drawing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { applyCodeBlockSourceEdits, serializeProjectLevel } from '@8f4e/editor-state';
import { onTestFinished, vi } from 'vitest';
import { createScopePlugin } from '../index';

export async function setup(
	source: readonly string[],
	{ installed = true, publish = true }: { installed?: boolean; publish?: boolean } = {}
) {
	const { project, compiled, memory } = await compileTestProgram(source);
	const { memoryViews, updateMemoryViews } = createMemoryViewManager(memory);
	let currentMemory: WebAssembly.Memory | null = memory;
	const getMemory = vi.fn(() => currentMemory);
	const harness = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	onTestFinished(harness.dispose);
	const { events, store, state, renderRegistry } = harness;
	const uninstall = installed ? harness.install(createScopePlugin({ getMemory })) : () => {};
	events.dispatch('loadProject', { project });
	const initialCompilation = { compiled, inputRevision: state.compilerInputRevision };
	events.dispatch('enterEditMode');
	const compileCurrent = async (options?: { startingMemoryAllocationUnitAddress?: number }) => {
		const inputRevision = state.compilerInputRevision;
		const project = serializeProjectLevel(state.project.rootLevel);
		const compiled = await compileProject(project, options);
		return { compiled, inputRevision };
	};
	const acceptCompilation = ({ compiled, inputRevision }: typeof initialCompilation) => {
		harness.publishCompileResult(compiled, inputRevision);
		store.set('compiler.isCompiling', false);
	};
	if (publish) acceptCompilation(initialCompilation);
	const block = state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
	const draw = createDrawContextMock();
	const render = (codeBlock = block) => {
		draw.clear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock, memoryViews });
	};
	const traces = () => draw.drawFill.mock.calls.filter(call => call[2] === PALETTE_INDICES.onDarkAccent);
	const backgrounds = () => draw.drawFill.mock.calls.filter(call => call[2] === PALETTE_INDICES.darkSurface);
	const update = (code: string[]) => applyCodeBlockSourceEdits(store, [{ codeBlock: block, code }]);
	return {
		...harness,
		block,
		draw,
		render,
		traces,
		backgrounds,
		update,
		memoryViews,
		compiled,
		initialCompilation,
		compileCurrent,
		getMemory,
		uninstall,
		acceptCompilation,
		replaceMemory: (next: WebAssembly.Memory | null) => {
			currentMemory = next;
			updateMemoryViews(next ?? new ArrayBuffer(0));
		},
	};
}
