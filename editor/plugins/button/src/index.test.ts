import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import initState, { setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { createEditorRenderRegistry, type MemoryViews, textToGlyphIds } from '@8f4e/web-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEvents } from './__tests__/events';
import { createDrawContextMock } from './__tests__/rendering';
import { createButtonPlugin } from './index';

const cleanups: Array<() => void> = [];
const source = ['module controls', 'int gate 0', '; @button &gate', 'moduleEnd'];

async function setup(code = source, installed = true, name = 'controls') {
	const project = parseProjectSource(['8f4e/v1', 'entry main', ...code, 'entryEnd'].join('\n'));
	const compiled = await compileProject(project);
	const buffer = new ArrayBuffer(65536);
	const memoryViews: MemoryViews = {
		int8: new Int8Array(buffer),
		int16: new Int16Array(buffer),
		int32: new Int32Array(buffer),
		uint8: new Uint8Array(buffer),
		uint16: new Uint16Array(buffer),
		float32: new Float32Array(buffer),
		float64: new Float64Array(buffer),
	};
	const events = createEvents();
	const write = vi.fn<MemoryWriter>(({ byteAddress, valueType }, value) => {
		const view = memoryViews[valueType];
		view[byteAddress / view.BYTES_PER_ELEMENT] = value;
	});
	const store = initState(events, {
		callbacks: {},
	});
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	const renderRegistry = createEditorRenderRegistry();
	const dispose = installed
		? createButtonPlugin({ writeMemory: write }).setup({
				store,
				events,
				menus: store.menus,
				layout: store.layout,
				loading: store.loading,
				renderRegistry,
			})
		: () => {};
	cleanups.push(() => {
		dispose();
		store.dispose();
	});
	const state = store.getState();
	events.dispatch('loadProject', { project });
	store.set('compiler.result', { ...compiled, inputRevision: state.compilerInputRevision });
	events.dispatch('enterEditMode');
	const codeBlock = state.project.activeLevel.blocks.find(block => block.name === name)!;
	const draw = createDrawContextMock();
	const render = () => {
		vi.mocked(draw.drawFill).mockClear();
		vi.mocked(draw.drawGlyphs).mockClear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock, memoryViews });
	};
	const point = (row = 2) => ({
		x: codeBlock.x + codeBlock.width - 4 * state.viewport.vGrid - state.viewport.x + 1,
		y: codeBlock.y + row * state.viewport.hGrid - state.viewport.y + 1,
	});
	const press = (row = 2) => events.dispatch('codeBlockPointerDown', { codeBlock, ...point(row) });
	const release = () => events.dispatch('codeBlockPointerUp');
	return { store, state, codeBlock, events, memoryViews, draw, write, render, point, press, release, dispose };
}

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

describe('button plugin', () => {
	it('presses and releases the target of a fixed reference', async () => {
		const test = await setup(['module controls', 'int gate 0', 'int& output &gate ; @button output', 'moduleEnd']);
		const address = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
	});
	it('derives geometry and draws released, pressed, and unmatched memory values', async () => {
		const test = await setup();
		test.render();
		const x = test.codeBlock.width - 32;
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(1, x, 32, PALETTE_INDICES.accentSurface, 32, 16);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[| ]'), PALETTE_INDICES.darkBase);
		test.press();
		test.render();
		expect(test.draw.drawFill).toHaveBeenNthCalledWith(2, x + 16, 32, PALETTE_INDICES.lightBase, 8, 16);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[ |]'), PALETTE_INDICES.darkBase);
		const address = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		test.memoryViews.int32[address] = 7;
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[__]'), PALETTE_INDICES.secondaryBase);
	});

	it.each([true, false])('presses and releases through pointer events with editing=%s', async editing => {
		const test = await setup(['module controls', 'int gate 0', '; @button &gate', '; @pos 40 20', 'moduleEnd']);
		test.store.set('editorMode', editing ? 'edit' : 'view');
		test.events.dispatch('pointerdown', { ...test.point(), buttons: 1, altKey: false });
		const address = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
		test.write.mockClear();
		test.release();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('writes configured float values and draws them from float memory', async () => {
		const test = await setup(['module controls', 'float gate 0.1', '; @button &gate 0.1 0.9', 'moduleEnd']);
		const address = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		test.memoryViews.float32[address] = 0.1;
		test.render();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			expect.any(Number),
			32,
			textToGlyphIds('[| ]'),
			PALETTE_INDICES.darkBase
		);
		test.press();
		test.render();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'float32' }, Math.fround(0.9));
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			expect.any(Number),
			32,
			textToGlyphIds('[ |]'),
			PALETTE_INDICES.darkBase
		);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'float32' }, Math.fround(0.1));
	});

	it.each([
		{ declaration: 'float64 gate 0.25', valueType: 'float64', offValue: 0.25, onValue: 0.75 },
		{ declaration: 'int8u[] gate 2 250 61', valueType: 'uint8', offValue: 250, onValue: 127 },
	] as const)(
		'reads and writes the full $declaration value without changing adjacent bytes',
		async ({ declaration, valueType, offValue, onValue }) => {
			const test = await setup(['module controls', declaration, `; @button &gate ${offValue} ${onValue}`, 'moduleEnd']);
			const { byteAddress } = test.state.compiler.result.memoryPlan.modules.controls.memory.gate;
			const view = test.memoryViews[valueType];
			const index = byteAddress / view.BYTES_PER_ELEMENT;
			const neighbor = byteAddress + view.BYTES_PER_ELEMENT;
			view[index] = offValue;
			test.memoryViews.uint8[neighbor] = 61;

			test.press();
			expect(view[index]).toBe(onValue);
			test.render();
			expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
				expect.any(Number),
				32,
				textToGlyphIds('[ |]'),
				PALETTE_INDICES.darkBase
			);
			test.release();
			expect(view[index]).toBe(offValue);
			expect(test.memoryViews.uint8[neighbor]).toBe(61);
		}
	);

	it('draws wrapped unsigned button values after pressing and releasing', async () => {
		const test = await setup(['module controls', 'int8u[] gate 2 255 61', '; @button &gate -1 256', 'moduleEnd']);
		const { byteAddress } = test.state.compiler.result.memoryPlan.modules.controls.memory.gate;
		const memory = test.memoryViews.uint8;
		memory[byteAddress] = 255;
		memory[byteAddress + 1] = 61;
		const x = test.codeBlock.width - 32;

		test.press();
		test.render();
		expect(memory[byteAddress]).toBe(0);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[ |]'), PALETTE_INDICES.darkBase);

		test.release();
		test.render();
		expect(memory[byteAddress]).toBe(255);
		expect(memory[byteAddress + 1]).toBe(61);
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(x, 32, textToGlyphIds('[| ]'), PALETTE_INDICES.darkBase);
	});

	it('hit-tests using block position, viewport origin, and directive row', async () => {
		const test = await setup();
		test.codeBlock.x = 200;
		test.codeBlock.y = 160;
		test.state.viewport.x = 150;
		test.state.viewport.y = 100;
		test.events.dispatch('codeBlockPointerDown', { codeBlock: test.codeBlock, x: 0, y: 0 });
		expect(test.write).not.toHaveBeenCalled();
		test.press();
		expect(test.write).toHaveBeenCalledOnce();
	});

	it('replaces button data after source edits and removes deleted directives', async () => {
		const test = await setup();
		test.store.projectTransactions.apply({
			updates: [
				{
					codeBlock: test.codeBlock,
					code: test.codeBlock.code.map((line, i) => (i === 2 ? '; @button &gate -5 100' : line)),
				},
			],
		});
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, 100);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, -5);
		test.store.projectTransactions.apply({
			updates: [
				{ codeBlock: test.codeBlock, code: test.codeBlock.code.map((line, i) => (i === 2 ? '; no widget' : line)) },
			],
		});
		test.write.mockClear();
		test.press();
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('recomputes positions after font dimensions change', async () => {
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
		test.press();
		expect(test.write).toHaveBeenCalledOnce();
	});

	it('supports multiple buttons in one block', async () => {
		const test = await setup([
			'module controls',
			'int gate 0',
			'int second 0',
			'; @button &gate',
			'; @button &second 10 20',
			'moduleEnd',
		]);
		const first = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		const second = test.state.compiler.result.memoryPlan.modules.controls.memory.second.allocationUnitAddress;
		test.press(3);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: first * 4, valueType: 'int32' }, 1);
		test.release();
		test.press(4);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: second * 4, valueType: 'int32' }, 20);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: second * 4, valueType: 'int32' }, 10);
	});

	it('resolves cross-module references through the public memory API', async () => {
		const test = await setup([
			'module controls',
			'int gate 0',
			'; @button &other:gate',
			'moduleEnd',
			'module other',
			'int gate 0',
			'moduleEnd',
		]);
		const address = test.state.compiler.result.memoryPlan.modules.other.memory.gate.allocationUnitAddress;
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
	});

	it('resolves group exposures and writes to their backing module', async () => {
		const test = await setup([
			'group controls',
			'expose gate &voice:gate',
			'; @button &gate',
			'entry main',
			'module voice',
			'int gate 0',
			'moduleEnd',
			'entryEnd',
			'groupEnd',
		]);
		const address = test.state.compiler.result.memoryPlan.modules['controls/voice'].memory.gate.allocationUnitAddress;
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
	});

	it('rebinds after compiler memory metadata changes and drops unresolved buttons', async () => {
		const test = await setup();
		const memory = { ...test.state.compiler.result.memoryPlan.modules.controls.memory };
		const layoutsChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutsChanged);
		const address = memory.gate.allocationUnitAddress + 4;
		memory.gate = {
			...memory.gate,
			allocationUnitAddress: address,
			byteAddress: address * Int32Array.BYTES_PER_ELEMENT,
		};
		test.store.set('compiler.result.memoryPlan.modules.controls.memory', { ...memory });
		expect(layoutsChanged).not.toHaveBeenCalled();
		test.press();
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
		delete memory.gate;
		test.store.set('compiler.result.memoryPlan.modules.controls.memory', memory);
		test.write.mockClear();
		test.press();
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.write).not.toHaveBeenCalled();
	});

	it('draws, presses, and releases a button in a trailing comment', async () => {
		const test = await setup(['module controls', 'int gate 0', 'int extra 0 ; @button &gate', 'moduleEnd']);
		const address = test.state.compiler.result.memoryPlan.modules.controls.memory.gate.allocationUnitAddress;
		test.render();
		expect(test.draw.drawGlyphs).toHaveBeenCalledWith(
			test.codeBlock.width - 32,
			32,
			textToGlyphIds('[| ]'),
			PALETTE_INDICES.darkBase
		);
		test.press();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 1);
		test.release();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'int32' }, 0);
	});

	it.each(['; @button &missing', '; @button &gate bad'])(
		'creates no button for an unresolved or invalid directive: %s',
		async line => {
			const test = await setup(['module controls', 'int gate 0', line, 'moduleEnd']);
			test.render();
			test.press();
			expect(test.draw.drawFill).not.toHaveBeenCalled();
			expect(test.write).not.toHaveBeenCalled();
		}
	);

	it('leaves only the generic parsed directive when the plugin is omitted', async () => {
		const test = await setup(source, false);
		expect(test.codeBlock.parsedDirectives).toContainEqual(
			expect.objectContaining({ name: 'button', args: ['&gate'] })
		);
		test.press();
		test.release();
		test.render();
		expect(test.write).not.toHaveBeenCalled();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
	});

	it('releases a held button and unregisters its listeners, directive, and drawer on disposal', async () => {
		const test = await setup();
		test.press();
		test.dispose();
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, 0);
		test.write.mockClear();
		test.press();
		test.release();
		test.render();
		expect(test.write).not.toHaveBeenCalled();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
	});

	it('keeps button data and held state independent across editors', async () => {
		const first = await setup();
		const second = await setup();
		first.press();
		second.release();
		expect(second.write).not.toHaveBeenCalled();
		first.dispose();
		second.press();
		second.render();
		expect(second.draw.drawGlyphs).toHaveBeenCalledWith(
			expect.any(Number),
			32,
			textToGlyphIds('[ |]'),
			PALETTE_INDICES.darkBase
		);
	});
});
