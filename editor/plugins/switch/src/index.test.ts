import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import { describe, expect, it, vi } from 'vitest';
import { createSwitchPlugin } from './index';

const source = ['module controls', 'int gate 0', '; @switch &gate', 'moduleEnd'];

async function setup(code = source, installed = true) {
	const write = vi.fn<MemoryWriter>();
	const fixture = await setupCompiledBlockTest(code, {
		blockName: 'controls',
		plugin: installed
			? ({ memory, memoryViews }) => {
					write.mockImplementation(({ byteAddress, valueType }, value) => {
						const view = memoryViews[valueType];
						view[byteAddress / view.BYTES_PER_ELEMENT] = value;
					});
					return createSwitchPlugin({ getMemory: () => memory, writeMemory: write });
				}
			: undefined,
	});
	const { block: codeBlock, compiled, state, events } = fixture;
	const address = compiled.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
	const press = () =>
		events.dispatch('codeBlockPointerDown', {
			codeBlock,
			x: codeBlock.x + codeBlock.width - 4 * state.viewport.vGrid - state.viewport.x + 1,
			y: codeBlock.y + 2 * state.viewport.hGrid - state.viewport.y + 1,
		});
	return { ...fixture, codeBlock, write, press, address };
}

describe('switch plugin', () => {
	it('toggles the target of a fixed reference', async () => {
		const test = await setup(['module controls', 'int gate 0', 'int& output &gate ; @switch output', 'moduleEnd']);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 1);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 0);
	});

	it.each([
		{ declaration: 'float64', valueType: 'float64', offValue: 0.25, onValue: 0.75 },
		{ declaration: 'float', valueType: 'float32', offValue: 0.1, onValue: 0.9 },
	] as const)('toggles and draws $declaration storage', async ({ declaration, valueType, offValue, onValue }) => {
		const test = await setup([
			'module controls',
			`${declaration} gate ${offValue}`,
			`; @switch &gate ${offValue} ${onValue}`,
			'moduleEnd',
		]);
		const { byteAddress } = test.state.compiler.result.memoryPlan.modules.controls.memory.gate;
		const view = test.memoryViews[valueType];
		const index = byteAddress / view.BYTES_PER_ELEMENT;
		view[index] = offValue;

		test.press();
		expect(test.write).toHaveBeenLastCalledWith(
			{ byteAddress, valueType },
			valueType === 'float32' ? Math.fround(onValue) : onValue
		);
		test.render();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			expect.any(Number),
			32,
			textToGlyphIds('[ |]'),
			PALETTE_INDICES.darkBase
		);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith(
			{ byteAddress, valueType },
			valueType === 'float32' ? Math.fround(offValue) : offValue
		);
	});

	it('derives switch geometry and draws the current memory value', async () => {
		const test = await setup();
		test.render();
		const x = test.codeBlock.width - 32;
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(1, x, 32, PALETTE_INDICES.accentSurface, 32, 16);
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(2, x + 8, 32, PALETTE_INDICES.lightBase, 8, 16);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[| ]'), PALETTE_INDICES.darkBase);
		test.memoryViews.int32[test.address] = 1;
		test.render();
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(2, x + 16, 32, PALETTE_INDICES.lightBase, 8, 16);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[ |]'), PALETTE_INDICES.darkBase);
	});

	it('toggles through the state event pipeline in view mode as well as edit mode', async () => {
		const test = await setup();
		test.store.set('editorMode', 'view');
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 1);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 0);
	});

	it('uses configured values and resets an unmatched value to off', async () => {
		const test = await setup(['module controls', 'int gate 0', '; @switch &gate -5 100', 'moduleEnd']);
		test.memoryViews.int32[test.address] = -5;
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 100);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, -5);
		test.memoryViews.int32[test.address] = 42;
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			test.codeBlock.width - 32,
			32,
			textToGlyphIds('[__]'),
			PALETTE_INDICES.secondaryBase
		);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, -5);
	});

	it('toggles between wrapped unsigned switch values and draws each state', async () => {
		const test = await setup(['module controls', 'int8u[] gate 2 0 61', '; @switch &gate -1 256', 'moduleEnd']);
		const { byteAddress } = test.state.compiler.result.memoryPlan.modules.controls.memory.gate;
		const memory = test.memoryViews.uint8;
		memory[byteAddress + 1] = 61;

		test.press();
		expect(memory[byteAddress]).toBe(255);
		test.press();
		expect(memory[byteAddress]).toBe(0);
		test.render();
		const x = test.codeBlock.width - 32;
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[ |]'), PALETTE_INDICES.darkBase);
		test.press();
		test.render();
		expect(memory[byteAddress]).toBe(255);
		expect(memory[byteAddress + 1]).toBe(61);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[| ]'), PALETTE_INDICES.darkBase);
	});

	it('hit-tests using the current block position and viewport offset', async () => {
		const test = await setup();
		test.codeBlock.x = 200;
		test.codeBlock.y = 160;
		test.state.viewport.x = 150;
		test.state.viewport.y = 100;
		test.events.dispatch('codeBlockPointerDown', { codeBlock: test.codeBlock, x: 0, y: 0 });
		expect(test.write).not.toHaveBeenCalled();
		test.press();
		expect(test.memoryViews.int32[test.address]).toBe(1);
	});

	it('replaces widgets after source edits and removes them when the directive is deleted', async () => {
		const test = await setup();
		test.store.projectTransactions.apply({
			updates: [
				{
					codeBlock: test.codeBlock,
					code: test.codeBlock.code.map((line, i) => (i === 2 ? '; @switch &gate 0 7' : line)),
				},
			],
		});
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 7);
		test.store.projectTransactions.apply({
			updates: [
				{ codeBlock: test.codeBlock, code: test.codeBlock.code.map((line, i) => (i === 2 ? '; no widget' : line)) },
			],
		});
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		test.write.mockClear();
		test.press();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('recomputes geometry when font dimensions change', async () => {
		const test = await setup();
		test.state.viewport.vGrid = 10;
		test.state.viewport.hGrid = 20;
		test.events.dispatch('gridSizeChanged');
		test.render();
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(
			1,
			test.codeBlock.width - 40,
			40,
			PALETTE_INDICES.accentSurface,
			40,
			20
		);
	});

	it('resolves cross-module memory references through the core memory API', async () => {
		const test = await setup([
			'module controls',
			'int gate 0',
			'; @switch &other:gate',
			'moduleEnd',
			'module other',
			'int gate 0',
			'moduleEnd',
		]);
		const address = test.state.compiler.result.memoryPlan.modules.other.memory.gate.allocationUnitAddress;
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		expect(test.memoryViews.int32[test.address]).toBe(0);
	});

	it('rebinds after compiler memory metadata changes and drops unresolved widgets', async () => {
		const test = await setup();
		const memory = { ...test.state.compiler.result.memoryPlan.modules.controls.memory };
		const layoutsChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutsChanged);
		const address = test.address + 4;
		memory.gate = {
			...memory.gate,
			allocationUnitAddress: address,
			byteAddress: address * Int32Array.BYTES_PER_ELEMENT,
		};
		test.store.set('compiler.result.memoryPlan.modules.controls.memory', { ...memory });
		expect(layoutsChanged).not.toHaveBeenCalled();
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		delete memory.gate;
		test.store.set('compiler.result.memoryPlan.modules.controls.memory', memory);
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
	});

	it('draws and toggles a switch in a trailing comment', async () => {
		const test = await setup(['module controls', 'int gate 0', 'int extra 0 ; @switch &gate', 'moduleEnd']);
		test.render();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			test.codeBlock.width - 32,
			32,
			textToGlyphIds('[| ]'),
			PALETTE_INDICES.darkBase
		);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: test.address * 4, valueType: 'int32' }, 1);
	});

	it.each(['; @switch &missing', '; @switch &gate bad'])(
		'creates no widget for unresolved or invalid directives: %s',
		async line => {
			const test = await setup(['module controls', 'int gate 0', line, 'moduleEnd']);
			test.render();
			test.press();
			expect(test.draw.drawFill).not.toHaveBeenCalled();
			expect(test.draw.drawGlyphs).not.toHaveBeenCalled();
			expect(test.write).not.toHaveBeenCalled();
		}
	);

	it('leaves the generic parsed directive in core when the plugin is omitted', async () => {
		const test = await setup(source, false);
		expect(test.codeBlock.parsedDirectives).toContainEqual(
			expect.objectContaining({ name: 'switch', args: ['&gate'] })
		);
		test.render();
		test.press();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('unregisters its directive, press handler, and drawer on disposal', async () => {
		const test = await setup();
		test.uninstall();
		test.render();
		test.press();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('keeps widget data and registrations independent across editor instances', async () => {
		const first = await setup();
		const second = await setup();
		first.press();
		expect(first.memoryViews.int32[first.address]).toBe(1);
		expect(second.memoryViews.int32[second.address]).toBe(0);
		first.uninstall();
		second.press();
		second.render();
		expect(second.memoryViews.int32[second.address]).toBe(1);
		expect(second.draw.drawGlyphs).toHaveBeenCalledWith(
			second.codeBlock.width - 32,
			32,
			textToGlyphIds('[ |]'),
			PALETTE_INDICES.darkBase
		);
	});
});
