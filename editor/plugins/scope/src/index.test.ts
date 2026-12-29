import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setup } from './__tests__/setup';
import * as sampling from './state/sampling';

const source = ['module audio', 'float level 0', '; @scope level 10 -1 1', 'moduleEnd'];

beforeEach(({ onTestFinished }) => {
	vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
	onTestFinished(() => void vi.useRealTimers());
});

describe('scope plugin', () => {
	it('samples one scalar at the requested rate without relying on rendering', async () => {
		const test = await setup(source);
		const index = test.compiled.memoryPlan.modules.audio.memory.level.byteAddress / 4;
		const height = test.state.viewport.hGrid * 8;
		test.render();
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(8);
		expect(test.backgrounds()).toHaveLength(1);
		expect(test.traces()).toHaveLength(0);
		const width = test.backgrounds()[0][3]!;
		vi.advanceTimersByTime(99);
		expect(test.getMemory).not.toHaveBeenCalled();

		test.memoryViews.float32[index] = -1;
		vi.advanceTimersByTime(1);
		test.memoryViews.float32[index] = 1;
		test.render();
		expect(test.traces().map(([x, y]) => [x, y])).toEqual([[width - 1, height - 1]]);
		test.render();
		expect(test.traces()).toHaveLength(1);
		expect(test.getMemory).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(100);
		test.memoryViews.float32[index] = 0;
		test.render();
		expect(test.traces().map(([x, y]) => [x, y])).toEqual([
			[width - 2, height - 1],
			[width - 1, 0],
		]);
		expect(test.getMemory).toHaveBeenCalledTimes(2);
	});

	it('keeps the newest sample at the right edge as the history wraps', async () => {
		const test = await setup(['module audio', 'float level -1', '; @scope level 250 -1 1', 'moduleEnd']);
		test.render();
		const width = test.backgrounds()[0][3]!;
		const height = test.state.viewport.hGrid * 8;
		vi.advanceTimersByTime(width * 4);
		const address = test.compiled.memoryPlan.modules.audio.memory.level.byteAddress / 4;
		test.memoryViews.float32[address] = 1;
		vi.advanceTimersByTime(4);
		test.render();
		expect(test.traces()).toHaveLength(width);
		expect(test.traces()[0].slice(0, 2)).toEqual([0, height - 1]);
		expect(test.traces().at(-1)!.slice(0, 2)).toEqual([width - 1, 0]);
		test.memoryViews.float32[address] = 0;
		vi.advanceTimersByTime(4);
		test.render();
		expect(
			test
				.traces()
				.slice(-2)
				.map(([x, y]) => [x, y])
		).toEqual([
			[width - 2, 0],
			[width - 1, height - 1 - Math.round((height - 1) / 2)],
		]);
		test.memoryViews.float32[address] = 1;
		vi.advanceTimersByTime(width * 4);
		test.render();
		const points = test.traces();
		expect(points).toHaveLength(width);
		expect(points.every(([, y]) => y === 0)).toBe(true);
		expect(points[0][0]).toBe(0);
		expect(points.at(-1)![0]).toBe(width - 1);
	});

	it('keeps history and timer cadence across compiler metadata and layout refreshes', async () => {
		const test = await setup(source);
		vi.advanceTimersByTime(150);
		test.acceptCompilation(await compileCurrentProject(test.state));
		vi.advanceTimersByTime(50);
		test.render();
		expect(test.traces()).toHaveLength(2);
		expect(test.getMemory).toHaveBeenCalledTimes(2);
		const width = test.backgrounds()[0][3]!;
		vi.advanceTimersByTime(width * 100);
		test.state.viewport.vGrid /= 2;
		test.events.dispatch('gridSizeChanged');
		test.render();
		expect(test.backgrounds()[0][3]).toBe(width / 2);
		expect(test.traces()).toHaveLength(width / 2);
	});

	it('rebinds sampling to relocated memory without a layout change', async () => {
		const test = await setup(source);
		const previousAddress = test.compiled.memoryPlan.modules.audio.memory.level.allocationUnitAddress;
		test.memoryViews.float32[previousAddress] = -1;
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces().at(-1)![1]).toBe(test.state.viewport.hGrid * 8 - 1);

		const relocated = await compileCurrentProject(test.state, { startingMemoryAllocationUnitAddress: 16 });
		const address = relocated.compiled.memoryPlan.modules.audio.memory.level.allocationUnitAddress;
		expect(address).not.toBe(previousAddress);
		test.memoryViews.float32[address] = 1;
		const onLayoutsChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', onLayoutsChanged);
		test.acceptCompilation(relocated);
		vi.advanceTimersByTime(100);

		test.render();
		expect(test.traces()).toHaveLength(1);
		expect(test.traces()[0][1]).toBe(0);
		expect(onLayoutsChanged).not.toHaveBeenCalled();
	});

	it('supports independently sampled scopes in the same block', async () => {
		const test = await setup([
			'module audio',
			'float left -1',
			'float right 1',
			'; @scope left 10',
			'; @scope right 20',
			'moduleEnd',
		]);
		expect(test.block.gaps.map(gap => [gap.startGridRow, gap.heightInRows])).toEqual([
			[4, 8],
			[13, 8],
		]);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.backgrounds()).toHaveLength(2);
		const groups = vi.mocked(test.draw.startGroup).mock.calls;
		expect(groups[1][1] - groups[0][1]).toBe(test.state.viewport.hGrid * 9);
		expect(test.traces().map(([, y]) => y)).toEqual([test.state.viewport.hGrid * 8 - 1, 0, 0]);
	});

	it('shares a sampling timer across blocks at the same rate, keeping their histories independent', async () => {
		const test = await setup([
			'module audio',
			'float level -1',
			'; @scope level 10',
			'moduleEnd',
			'module other',
			'float level 1',
			'; @scope level 10',
			'moduleEnd',
		]);
		const other = test.state.project.activeLevel.blocks.find(block => block.name === 'other')!;
		const height = test.state.viewport.hGrid * 8;
		vi.advanceTimersByTime(100);
		expect(test.getMemory).toHaveBeenCalledTimes(1);
		test.render();
		expect(test.traces().map(([, y]) => y)).toEqual([height - 1]);
		test.render(other);
		expect(test.traces().map(([, y]) => y)).toEqual([0]);

		// A non-finite sample in one scope must not prevent the other from sampling.
		const address = test.compiled.memoryPlan.modules.audio.memory.level.byteAddress / 4;
		test.memoryViews.float32[address] = Number.NaN;
		vi.advanceTimersByTime(100);
		expect(test.getMemory).toHaveBeenCalledTimes(2);
		test.render();
		expect(test.traces()).toHaveLength(1);
		test.render(other);
		expect(test.traces().map(([, y]) => y)).toEqual([0, 0]);
	});

	it.each([
		'int8[] level 1 127',
		'int8u[] level 1 255',
		'int16[] level 1 32767',
		'int16u[] level 1 65535',
		'int level 2147483647',
		'float level 1',
		'float64 level 1',
	])('uses the typed default display range for %s', async declaration => {
		const test = await setup(['module audio', declaration, '; @scope &level 10', 'moduleEnd']);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces()).toHaveLength(1);
		expect(test.traces()[0][1]).toBe(0);
	});

	it('follows live typed pointers and the current compiler memory instance', async () => {
		const test = await setup([
			'module audio',
			'float first -1',
			'float second 1',
			'float* pointer &first',
			'; @scope pointer 10',
			'moduleEnd',
		]);
		const memory = test.compiled.memoryPlan.modules.audio.memory;
		vi.advanceTimersByTime(100);
		test.memoryViews.int32[memory.pointer.allocationUnitAddress] = memory.second.byteAddress;
		vi.advanceTimersByTime(100);
		const replacement = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
		new Int32Array(replacement.buffer)[memory.pointer.allocationUnitAddress] = memory.second.byteAddress;
		new Float32Array(replacement.buffer)[memory.second.byteAddress / 4] = 0;
		test.replaceMemory(replacement);
		vi.advanceTimersByTime(100);
		test.render();
		const height = test.state.viewport.hGrid * 8;
		expect(test.traces().map(([, y]) => y)).toEqual([height - 1, 0, height - 1 - Math.round((height - 1) / 2)]);
	});

	it('resolves group-exposed values', async () => {
		const test = await setup([
			'8f4e/v1',
			'entry main',
			'group audio',
			'expose level &voice:value',
			'; @scope &level 10',
			'entry main',
			'module voice',
			'float value 1',
			'moduleEnd',
			'entryEnd',
			'groupEnd',
			'entryEnd',
		]);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces()).toHaveLength(1);
		expect(test.traces()[0][1]).toBe(0);
	});

	it('reserves space before compilation, pauses for stale metadata, and resumes after compilation', async () => {
		const test = await setup(source, { publish: false });
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(8);
		vi.advanceTimersByTime(100);
		expect(test.getMemory).not.toHaveBeenCalled();
		test.acceptCompilation(test.initialCompilation);
		vi.advanceTimersByTime(100);
		expect(test.getMemory).toHaveBeenCalledTimes(1);

		expect(test.update(['module audio', 'float level 1', '; @scope level 10 -1 1', 'moduleEnd'])).toBe(true);
		const editedRevision = test.state.compilerInputRevision;
		expect(editedRevision).toBeGreaterThan(test.initialCompilation.inputRevision);
		expect(test.state.compiler.result.inputRevision).toBe(test.initialCompilation.inputRevision);
		vi.advanceTimersByTime(200);
		expect(test.getMemory).toHaveBeenCalledTimes(1);

		const next = await compileCurrentProject(test.state);
		expect(next.inputRevision).toBe(editedRevision);
		const address = next.compiled.memoryPlan.modules.audio.memory.level.allocationUnitAddress;
		test.memoryViews.float32[address] = 1;
		test.acceptCompilation(next);
		expect(test.state.compiler.result.inputRevision).toBe(editedRevision);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.getMemory).toHaveBeenCalledTimes(2);
		expect(test.traces()).toHaveLength(2);
		expect(test.traces().at(-1)![1]).toBe(0);
	});

	it('reports a code error above 250 Hz before compilation and clears it when the rate is corrected', async () => {
		const invalid = ['module audio', 'float level 0', '; @scope level 251 -1 1', 'moduleEnd'];
		const test = await setup(invalid, { publish: false });
		expect(test.state.codeErrors.scope).toEqual([
			{
				codeBlockId: test.block.creationIndex,
				projectPath: test.block.projectPath,
				lineNumber: 2,
				message: '@scope: sample rate must not exceed 250 Hz.',
			},
		]);
		expect(test.block.gaps.length).toBe(0);
		test.acceptCompilation(test.initialCompilation);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.getMemory).not.toHaveBeenCalled();
		expect(test.backgrounds()).toHaveLength(0);

		test.update(invalid.map(line => line.replace('251', '250')));
		expect(test.state.codeErrors.scope).toEqual([]);
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(8);
		test.acceptCompilation(await compileCurrentProject(test.state));
		vi.advanceTimersByTime(4);
		test.render();
		expect(test.traces()).toHaveLength(1);

		test.update(invalid);
		test.acceptCompilation(await compileCurrentProject(test.state));
		vi.advanceTimersByTime(100);
		expect(test.getMemory).toHaveBeenCalledTimes(1);
		expect(test.state.codeErrors.scope).toHaveLength(1);
		test.update(['module audio', 'float level 0', 'moduleEnd']);
		expect(test.state.codeErrors.scope).toEqual([]);
	});

	it('keeps scope errors for nested source and removes only its own errors on disposal', async () => {
		const test = await setup([
			'8f4e/v1',
			'entry main',
			'group audio',
			'entry main',
			'module voice',
			'float value 1',
			'; @scope value 500',
			'moduleEnd',
			'entryEnd',
			'groupEnd',
			'entryEnd',
		]);
		const voice = test.block.childLevel!.blocks.find(block => block.name === 'voice')!;
		expect(test.state.codeErrors.scope).toEqual([
			{
				codeBlockId: voice.creationIndex,
				projectPath: voice.projectPath,
				lineNumber: 2,
				message: '@scope: sample rate must not exceed 250 Hz.',
			},
		]);
		const otherErrors = [{ message: 'Other contributor' }];
		test.store.set('codeErrors.other', otherErrors);
		test.uninstall();
		expect(test.state.codeErrors.scope).toBeUndefined();
		expect(test.state.codeErrors.other).toBe(otherErrors);
	});

	it('skips missing or non-finite samples and releases history on a changed binding', async () => {
		const test = await setup(source);
		const index = test.compiled.memoryPlan.modules.audio.memory.level.byteAddress / 4;
		test.memoryViews.float32[index] = Number.NaN;
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces()).toHaveLength(0);
		test.memoryViews.float32[index] = 1;
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces()).toHaveLength(1);
		test.update(['module audio', 'float level 0', '; @scope level 20 -1 1', 'moduleEnd']);
		test.acceptCompilation(await compileCurrentProject(test.state));
		test.render();
		expect(test.traces()).toHaveLength(0);
		vi.advanceTimersByTime(50);
		test.render();
		expect(test.traces()).toHaveLength(1);
		test.update(['module audio', 'float level 0', '; @scope missing 10', 'moduleEnd']);
		test.acceptCompilation(await compileCurrentProject(test.state));
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(8);
		expect(test.backgrounds()).toHaveLength(0);
		expect(test.traces()).toHaveLength(0);
	});

	it('stops sampling inactive project levels and restarts when revisiting them', async () => {
		const test = await setup([
			'8f4e/v1',
			'entry main',
			'group audio',
			'entry main',
			'module voice',
			'float value 1',
			'; @scope value 10',
			'moduleEnd',
			'entryEnd',
			'groupEnd',
			'entryEnd',
		]);
		const voice = test.block.childLevel!.blocks.find(block => block.name === 'voice')!;
		vi.advanceTimersByTime(100);
		expect(test.getMemory).not.toHaveBeenCalled();
		test.events.dispatch('openProjectGroup', { codeBlock: test.block });
		vi.advanceTimersByTime(100);
		test.render(voice);
		expect(test.traces()).toHaveLength(1);
		test.events.dispatch('goToRootProjectGroup');
		vi.advanceTimersByTime(100);
		expect(test.getMemory).toHaveBeenCalledTimes(1);
		test.events.dispatch('openProjectGroup', { codeBlock: test.block });
		vi.advanceTimersByTime(100);
		test.render(voice);
		expect(test.traces()).toHaveLength(2);
	});

	it('does not resynchronize active timers for layout changes in an inactive group', async () => {
		const createSampler = sampling.createScopeSampler;
		const sampler = vi.spyOn(sampling, 'createScopeSampler').mockImplementation(getMemory => {
			const actual = createSampler(getMemory);
			return { ...actual, sync: vi.fn(actual.sync) };
		});
		try {
			const test = await setup([
				'8f4e/v1',
				'entry main',
				'module audio',
				'float level 0',
				'; @scope level 10',
				'moduleEnd',
				'group nested',
				'entry main',
				'module voice',
				'float value 1',
				'; @scope value 20',
				'moduleEnd',
				'entryEnd',
				'groupEnd',
				'entryEnd',
			]);
			const group = test.state.project.activeLevel.blocks.find(block => block.name === 'nested')!;
			const voice = group.childLevel!.blocks.find(block => block.name === 'voice')!;
			const sync = vi.mocked(sampler.mock.results[0].value.sync);
			const contribution = test.store.layout.createContribution();
			const space = { gaps: [{ sourceLineIndex: 1, heightInRows: 1 }] };
			try {
				sync.mockClear();
				contribution.update(voice, space);
				expect(voice.gaps.find(gap => gap.displayRow === 1)?.heightInRows).toBe(1);
				expect(sync).not.toHaveBeenCalled();
				contribution.update(test.block, space);
				expect(sync).toHaveBeenCalled();
			} finally {
				contribution.dispose();
			}
		} finally {
			sampler.mockRestore();
		}
	});

	it('is optional and cleans up timers and layout independently for each installation', async () => {
		const omitted = await setup(source, { installed: false });
		const first = await setup(source);
		const second = await setup(source);
		vi.advanceTimersByTime(100);
		omitted.render();
		expect(omitted.block.gaps.length).toBe(0);
		expect(omitted.getMemory).not.toHaveBeenCalled();
		first.update(['module audio', 'float level 0', 'moduleEnd']);
		first.acceptCompilation(await compileCurrentProject(first.state));
		vi.advanceTimersByTime(100);
		expect(first.getMemory).toHaveBeenCalledTimes(1);
		expect(first.block.gaps.length).toBe(0);
		first.update(source);
		first.acceptCompilation(await compileCurrentProject(first.state));
		vi.advanceTimersByTime(100);
		first.uninstall();
		vi.advanceTimersByTime(100);
		first.render();
		second.render();
		expect(first.getMemory).toHaveBeenCalledTimes(2);
		expect(first.block.gaps.length).toBe(0);
		expect(first.backgrounds()).toHaveLength(0);
		expect(second.traces()).toHaveLength(4);
	});

	it('pauses a folded scope and resumes with its prior history when expanded', async () => {
		const test = await setup(['module audio', 'float level 0', '; @hide', '; @scope level 10 -1 1', 'moduleEnd']);
		const address = test.compiled.memoryPlan.modules.audio.memory.level.byteAddress / 4;
		test.store.set('project.activeLevel.selectedBlock', test.block);
		test.memoryViews.float32[address] = -1;
		vi.advanceTimersByTime(100);
		test.memoryViews.float32[address] = 1;
		vi.advanceTimersByTime(100);
		test.render();
		const samples = test.traces();
		expect(samples).toHaveLength(2);

		test.store.set('project.activeLevel.selectedBlock', undefined);
		test.memoryViews.float32[address] = 0;
		vi.advanceTimersByTime(300);
		test.render();
		expect(test.backgrounds()).toHaveLength(0);
		expect(test.getMemory).toHaveBeenCalledTimes(2);

		test.store.set('project.activeLevel.selectedBlock', test.block);
		test.render();
		expect(test.traces()).toEqual(samples);
		vi.advanceTimersByTime(100);
		test.render();
		expect(test.traces()).toHaveLength(3);
		expect(test.getMemory).toHaveBeenCalledTimes(3);
	});
});
