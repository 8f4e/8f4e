import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { describe, expect, it, vi } from 'vitest';
import { exposedSource } from './__tests__/exposed-source';
import { barsPlugin } from './index';

const source = ['module audio', 'int8[] samples 4 0 1 2 3', '; @bars &samples count(samples) 0 3', 'moduleEnd'];
const setup = (code: readonly string[]) => setupCompiledBlockTest(code, { blockName: 'audio', plugin: barsPlugin });

describe('bars plugin', () => {
	it('draws a fixed-reference buffer using its backing element count', async () => {
		const test = await setup([
			'module audio',
			'float[] samples 3 0.25 0.5 1',
			'float& buffer &samples',
			'; @bars buffer count(buffer) 0 1',
			'moduleEnd',
		]);
		test.render();
		const bars = vi.mocked(test.draw.drawFill).mock.calls.filter(call => call[2] === PALETTE_INDICES.detailBase);
		expect(bars.map(call => call[4])).toEqual([32, 64, 128]);
	});
	it.each(['int8', 'int8u', 'int16', 'int16u', 'int', 'float', 'float64'])(
		'lays out and draws %s arrays',
		async type => {
			const test = await setup([
				'module audio',
				`${type}[] samples 4 0 1 2 3`,
				'; @bars &samples count(samples) 0 3',
				'moduleEnd',
			]);
			test.render();
			expect(test.block.gaps.get(2)?.size).toBe(8);
			expect(test.draw.drawFill).toHaveBeenCalledWith(
				0,
				0,
				PALETTE_INDICES.darkSurface,
				expect.any(Number),
				test.state.viewport.hGrid * 8
			);
			expect(vi.mocked(test.draw.drawFill).mock.calls.length).toBeGreaterThan(1);
		}
	);
	it.each(['pointer', '*address'])('reads %s and a runtime length on each frame', async source => {
		const test = await setup([
			'module audio',
			'int8[] samples 4 0 1 2 3',
			'int8[] alternate 4 3 2 1 0',
			'int8* pointer &samples',
			'int8** address &pointer',
			'int length 4',
			`; @bars ${source} length 0 3`,
			'moduleEnd',
		]);
		test.render();
		const before = vi.mocked(test.draw.drawFill).mock.calls.length;
		const { memory } = test.compiled.memoryPlan.modules.audio;
		test.memoryViews.int32[memory.pointer.allocationUnitAddress] = memory.alternate.byteAddress;
		test.memoryViews.int32[memory.length.allocationUnitAddress] = 1;
		test.render();
		expect(vi.mocked(test.draw.drawFill).mock.calls.length).toBeLessThan(before);
		const bars = vi.mocked(test.draw.drawFill).mock.calls.filter(call => call[2] === PALETTE_INDICES.detailBase);
		expect(bars).toEqual([[0, 0, PALETTE_INDICES.detailBase, expect.any(Number), test.state.viewport.hGrid * 8]]);
	});
	it('resolves arrays exposed by a project group', async () => {
		const test = await setup(exposedSource);
		test.render();
		expect(vi.mocked(test.draw.drawFill).mock.calls.length).toBeGreaterThan(1);
	});
	it('rebinds relocated samples without recalculating block layout', async () => {
		const test = await setup(source);
		const layoutChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutChanged);
		const inputRevision = test.state.compilerInputRevision;
		const replacement = await compileProject(
			parseProjectSource(['8f4e/v1', 'entry main', ...source, 'entryEnd'].join('\n')),
			{
				cache: test.compiled.cache,
				startingMemoryAllocationUnitAddress: 16,
			}
		);
		const samples = replacement.memoryPlan.modules.audio.memory.samples;
		expect(samples.byteAddress).not.toBe(test.compiled.memoryPlan.modules.audio.memory.samples.byteAddress);
		test.memoryViews.int8.fill(3, samples.byteAddress, samples.byteAddress + 4);
		test.publishCompileResult(replacement, inputRevision);
		test.render();
		const bars = vi.mocked(test.draw.drawFill).mock.calls.filter(call => call[2] === PALETTE_INDICES.detailBase);
		expect(bars.map(call => call[4])).toEqual(Array(4).fill(test.state.viewport.hGrid * 8));
		expect(layoutChanged).not.toHaveBeenCalled();
	});
	it('removes stale data after source changes and restores it when memory becomes available', async () => {
		const test = await setup(source);
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalled();
		test.update(['module audio', '; @bars &missing 4', 'moduleEnd']);
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		test.update(source);
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalled();
	});
	it('is optional, releases layout and drawing, and keeps editors independent', async () => {
		const omitted = await setupCompiledBlockTest(source, { blockName: 'audio' });
		omitted.render();
		expect(omitted.block.gaps.size).toBe(0);
		expect(omitted.draw.drawFill).not.toHaveBeenCalled();
		const first = await setup(source);
		const second = await setup(source);
		first.uninstall();
		first.update(source);
		first.render();
		second.render();
		expect(first.block.gaps.size).toBe(0);
		expect(first.draw.drawFill).not.toHaveBeenCalled();
		expect(second.draw.drawFill).toHaveBeenCalled();
	});
});
