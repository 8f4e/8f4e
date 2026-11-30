import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { describe, expect, it, vi } from 'vitest';
import { exposedSource } from './__tests__/exposed-source';
import { meterPlugin } from './index';

const source = ['module audio', 'float level 0.5 ; @meter', 'moduleEnd'];
const setup = (code: readonly string[]) => setupCompiledBlockTest(code, { blockName: 'audio', plugin: meterPlugin });

describe('meter plugin', () => {
	it.each(['', 'level'])('reads an inline fixed reference with @meter %s', async expression => {
		const test = await setup([
			'module audio',
			'float sample 0.5',
			`float& level &sample ; @meter ${expression}`,
			'moduleEnd',
		]);
		test.render();
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.positiveBase, Math.round(width / 2), 16);
	});
	it('uses the compiled declaration for an anonymous inline meter', async () => {
		const test = await setup(['module audio', 'float 0.5 ; @meter', 'moduleEnd']);
		test.render();
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 2),
			test.state.viewport.hGrid
		);
	});
	it.each([
		{ type: 'int8', declaration: 'int8[] level 1 -64', range: '-128 128' },
		{ type: 'int8u', declaration: 'int8u[] level 1 200', range: '0 400' },
		{ type: 'int16', declaration: 'int16[] level 1 -16384', range: '-32768 32768' },
		{ type: 'int16u', declaration: 'int16u[] level 1 40000', range: '0 80000' },
		{ type: 'int', declaration: 'int level -1073741824', range: '-2147483648 2147483648' },
		{ type: 'float', declaration: 'float level 0.5', range: '0 1' },
		{ type: 'float64', declaration: 'float64 level 0.125', range: '0 0.25' },
	])('draws the live $type value at half amplitude', async ({ declaration, range }) => {
		const test = await setup(['module audio', `${declaration} ; @meter level ${range}`, 'moduleEnd']);
		test.render();
		expect(test.block.gaps.get(1)?.size).toBe(1);
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.darkSurface,
			expect.any(Number),
			test.state.viewport.hGrid
		);
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 2),
			test.state.viewport.hGrid
		);
	});
	it.each(['pointer', '*address'])('reads %s and honors explicit ranges', async source => {
		const test = await setup([
			'module audio',
			'float level 0.5',
			'float* pointer &level',
			'float** address &pointer',
			`; @meter ${source} 0 1`,
			'moduleEnd',
		]);
		test.render();
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 2),
			test.state.viewport.hGrid
		);
	});
	it('resolves exposed scalar memory', async () => {
		const test = await setup(exposedSource);
		test.render();
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 4),
			test.state.viewport.hGrid
		);
		const level = test.compiled.memoryPlan.modules['audio/voice'].memory.level;
		test.memoryViews.float32[level.allocationUnitAddress] = 0.5;
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 2),
			test.state.viewport.hGrid
		);
	});
	it('drops unresolved references and rebuilds after edits', async () => {
		const test = await setup(source);
		test.update(['module audio', '; @meter missing', 'moduleEnd']);
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		test.update(source);
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalled();
	});
	it('reserves space for an inline declaration and binds its memory when compilation succeeds without changing layout', async () => {
		const test = await setup(source);
		test.update(['module audio', '; @meter', 'moduleEnd']);
		test.render();
		expect(test.block.gaps.size).toBe(0);
		expect(test.draw.drawFill).not.toHaveBeenCalled();

		const renamed = ['module audio', 'float renamed 0.5 ; @meter', 'moduleEnd'];
		test.update(renamed);
		test.render();
		expect(test.block.gaps.get(1)?.size).toBe(1);
		expect(test.draw.drawFill).not.toHaveBeenCalled();

		const layoutChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutChanged);
		const inputRevision = test.state.compilerInputRevision;
		const replacement = await compileProject(
			parseProjectSource(['8f4e/v1', 'entry main', ...renamed, 'entryEnd'].join('\n')),
			{
				cache: test.compiled.cache,
			}
		);
		test.memoryViews.float32[replacement.memoryPlan.modules.audio.memory.renamed.allocationUnitAddress] = 0.5;
		test.publishCompileResult(replacement, inputRevision);
		test.render();
		const width = test.block.width - (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.positiveBase,
			Math.round(width / 2),
			test.state.viewport.hGrid
		);
		expect(layoutChanged).not.toHaveBeenCalled();
	});
	it('is optional, disposes its contributions, and isolates editors', async () => {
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
