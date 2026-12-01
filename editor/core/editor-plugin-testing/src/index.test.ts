import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import { expect, it, onTestFinished, vi } from 'vitest';
import { compileCurrentProject, compileTestProject } from './compile';
import { createPluginTestHarness } from './index';
import { setupCompiledBlockTest } from './program';

const source = ['module voice', 'int sample 7', 'moduleEnd', 'module other', 'moduleEnd'];

it('loads all blocks and initializes isolated memory for each compiled fixture', async () => {
	const first = await setupCompiledBlockTest(source, { blockName: 'voice' });
	const fullSource = ['8f4e/v1', 'entry main', ...source, 'entryEnd'].join('\r\n');
	const second = await setupCompiledBlockTest(fullSource, { blockName: 'voice', mode: 'view' });
	const address = first.compiled.memoryPlan.modules.voice.memory.sample.allocationUnitAddress;

	const blocks = first.state.project.activeLevel.blocks;
	expect(blocks.map(block => block.name)).toEqual(expect.arrayContaining(['voice', 'other']));
	expect(blocks.find(block => block.name === 'voice')).toBe(first.block);
	expect(first.state.compiler.result.inputRevision).toBe(first.state.compilerInputRevision);
	expect(first.state.editorMode).toBe('edit');
	expect(second.state.editorMode).toBe('view');
	expect(first.memoryViews.int32.buffer).toBe(first.memory.buffer);
	expect(first.memoryViews.int32[address]).toBe(7);
	first.memoryViews.int32[address] = 42;
	expect(second.memoryViews.int32[address]).toBe(7);
});

it('can compile metadata without instantiating the emitted program', async () => {
	const instantiate = vi.spyOn(WebAssembly, 'instantiate');
	onTestFinished(() => instantiate.mockRestore());
	const { compiled } = await compileTestProject(source);

	expect(compiled.memoryPlan.modules.voice.memory.sample).toBeDefined();
	expect(instantiate).not.toHaveBeenCalled();
});

it('can start before grid settlement and await async plugin listeners', async () => {
	const fixture = createPluginTestHarness({}, { gridSize: null });
	onTestFinished(fixture.dispose);
	const afterAwait = vi.fn();
	fixture.install({
		id: 'startup-probe',
		setup({ events }) {
			const listener = async () => {
				await Promise.resolve();
				await Promise.resolve();
				afterAwait();
			};
			events.on('prepareInitialProject', listener);
			return () => events.off('prepareInitialProject', listener);
		},
	});

	expect(fixture.state.gridSizeReady).toBe(false);
	await fixture.dispatchAsync('prepareInitialProject');
	expect(afterAwait).toHaveBeenCalledOnce();
});

it('resolves project font and palette settings when loading a compiled fixture', async () => {
	const fixture = await setupCompiledBlockTest(
		[
			'8f4e/v1',
			'note settings',
			'; @config font spleen5x8',
			'; @config color.ink #361845',
			'noteEnd',
			'entry main',
			...source,
			'entryEnd',
		],
		{ blockName: 'voice' }
	);

	expect(fixture.state.editorConfig).toEqual({ font: 'spleen5x8', color: { ink: '#361845' } });
	expect(fixture.state.codeErrors['editor-directives']).toEqual([]);
});

it('draws only the selected block, clears earlier draw calls, and keeps services during plugin uninstall', async () => {
	const setup = vi.fn();
	const fixture = await setupCompiledBlockTest(source, {
		blockName: 'voice',
		plugin: {
			id: 'drawing-probe',
			setup({ renderRegistry, store }) {
				setup(store.getState().project.activeLevel.blocks.length);
				return renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock }) => {
					draw.drawFill(0, 0, PALETTE_INDICES.lightBase, codeBlock.width, 1);
				});
			},
		},
	});
	expect(setup).toHaveBeenCalledExactlyOnceWith(0);
	fixture.render();
	fixture.render();
	expect(fixture.draw.drawFill).toHaveBeenCalledExactlyOnceWith(
		0,
		0,
		PALETTE_INDICES.lightBase,
		fixture.block.width,
		1
	);

	fixture.uninstall();
	fixture.uninstall();
	fixture.update(['module voice', 'int sample 8', 'moduleEnd']);
	fixture.render();
	expect(fixture.block.code[1]).toBe('int sample 8');
	expect(fixture.draw.drawFill).not.toHaveBeenCalled();
});

it('supports installing a plugin explicitly after source and compiler metadata are ready', async () => {
	const { project, compiled } = await compileTestProject(source);
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	harness.events.dispatch('loadProject', { project });
	harness.publishCompileResult(compiled, harness.state.compilerInputRevision);
	expect(harness.state.compiler.result.memoryGeneration).toBe(1);
	expect(harness.state.compiler.result.memoryDefaultWriteVersions).toEqual({});
	const setup = vi.fn<EditorPlugin['setup']>(() => () => {});

	harness.install({ id: 'late-plugin', setup });
	const { store } = setup.mock.calls[0][0];
	expect(store.getState().project.activeLevel.blocks.map(block => block.name)).toContain('voice');
	expect(store.getState().compiler.result.memoryPlan).toBe(compiled.memoryPlan);
});

it('publishes the compiled input revision even if the source has since changed', async () => {
	const { project, compiled } = await compileTestProject(source);
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	harness.events.dispatch('loadProject', { project });
	const inputRevision = harness.state.compilerInputRevision;
	const codeBlock = harness.state.project.activeLevel.blocks.find(block => block.name === 'voice')!;
	applyCodeBlockSourceEdits(harness.store, [{ codeBlock, code: ['module voice', 'int sample 8', 'moduleEnd'] }]);

	expect(harness.state.compilerInputRevision).toBeGreaterThan(inputRevision);
	harness.publishCompileResult(compiled, inputRevision, { memoryGeneration: 4, memoryDefaultWriteVersions: { 0: 3 } });
	expect(harness.state.compiler.result.inputRevision).toBe(inputRevision);
	expect(harness.state.compiler.result.memoryGeneration).toBe(4);
	expect(harness.state.compiler.result.memoryDefaultWriteVersions).toEqual({ 0: 3 });
});

it('keeps the loaded source snapshot and its revision paired while compilation is pending', async () => {
	const fixture = await setupCompiledBlockTest(source, { blockName: 'voice' });
	const inputRevision = fixture.state.compilerInputRevision;
	const pending = compileCurrentProject(fixture.state, { startingMemoryAllocationUnitAddress: 16 });
	fixture.update(['module voice', 'int replacement 8', 'moduleEnd']);

	const { compiled, inputRevision: compiledRevision } = await pending;
	const { memory } = compiled.memoryPlan.modules.voice;
	expect(compiledRevision).toBe(inputRevision);
	expect(fixture.state.compilerInputRevision).toBeGreaterThan(compiledRevision);
	expect(memory.sample.allocationUnitAddress).toBe(16);
	expect(memory.replacement).toBeUndefined();
});

it('uses the supplied cleanup hook to dispose the fixture', async () => {
	const register = vi.fn<(cleanup: () => void) => void>();
	const uninstall = vi.fn();
	const fixture = await setupCompiledBlockTest(source, {
		blockName: 'voice',
		plugin: { id: 'cleanup-probe', setup: () => uninstall },
		onTestFinished: register,
	});
	try {
		expect(uninstall).not.toHaveBeenCalled();
		expect(register).toHaveBeenCalledOnce();
		register.mock.calls[0][0]();
		expect(uninstall).toHaveBeenCalledOnce();
	} finally {
		fixture.dispose();
	}
});

it('continues teardown in reverse order when a plugin disposer throws', () => {
	const harness = createPluginTestHarness();
	const calls: string[] = [];
	const listener = vi.fn();
	harness.events.on('testEvent', listener);
	harness.install({ id: 'first', setup: () => () => calls.push('first') });
	harness.install({
		id: 'second',
		setup: () => () => {
			calls.push('second');
			throw new Error('disposal failed');
		},
	});

	expect(harness.dispose).toThrow('disposal failed');
	expect(calls).toEqual(['second', 'first']);
	harness.events.dispatch('testEvent');
	expect(listener).not.toHaveBeenCalled();
	expect(harness.dispose).not.toThrow();
});
