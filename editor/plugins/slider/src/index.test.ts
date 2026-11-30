import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import initState, { displayRowToGridRow, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { MemoryWriter } from '@8f4e/editor-state-types';
import { createEditorRenderRegistry, type MemoryViews } from '@8f4e/web-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEvents } from './__tests__/events';
import { createDrawContextMock } from './__tests__/rendering';
import { createSliderPlugin } from './index';

const cleanups: Array<() => void> = [];
const source = ['module controls', 'float gain 0.25', '; @slider &gain 0 1 0.01', '; @pos 40 20', 'moduleEnd'];

async function setup(code = source, installed = true, name = 'controls') {
	const project = parseProjectSource(['8f4e/v1', 'entry main', ...code, 'entryEnd'].join('\n'));
	const compiled = await compileProject(project);
	const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
	const getMemory = vi.fn<() => WebAssembly.Memory | null>(() => memory);
	const { buffer } = memory;
	const memoryViews: MemoryViews = {
		int8: new Int8Array(buffer),
		uint8: new Uint8Array(buffer),
		int16: new Int16Array(buffer),
		uint16: new Uint16Array(buffer),
		int32: new Int32Array(buffer),
		float32: new Float32Array(buffer),
		float64: new Float64Array(buffer),
	};
	const events = createEvents();
	const write = vi.fn<MemoryWriter>(({ byteAddress, valueType }, value) => {
		const view = memoryViews[valueType];
		view[byteAddress / view.BYTES_PER_ELEMENT] = value;
	});
	const store = initState(events, {
		callbacks: {
			getWordFromMemory: address => memoryViews.int32[address],
		},
	});
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	const renderRegistry = createEditorRenderRegistry();
	const dispose = installed
		? createSliderPlugin({ getMemory, writeMemory: write }).setup({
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
	const block = state.project.activeLevel.blocks.find(block => block.name === name)!;
	const initialRevision = state.compilerInputRevision;
	const draw = createDrawContextMock();
	const render = () => {
		vi.mocked(draw.drawFill).mockClear();
		vi.mocked(draw.drawGlyphs).mockClear();
		vi.mocked(draw.startGroup).mockClear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock: block, memoryViews });
	};
	const point = (position = 0.5, sourceLineIndex = 2) => {
		const x = (block.lineNumberColumnWidth + 2) * state.viewport.vGrid;
		const width = block.width - x;
		const row = block.displayModel.sourceLineIndexToDisplayRow[sourceLineIndex]!;
		return {
			x: block.x + x + position * width - state.viewport.x,
			y: block.y + (displayRowToGridRow(row, block.gaps) + 1) * state.viewport.hGrid - state.viewport.y + 1,
		};
	};
	const press = (position = 0.5, row = 2) =>
		events.dispatch('codeBlockPointerDown', { codeBlock: block, ...point(position, row) });
	const move = (position: number) => {
		const event = {
			...point(position),
			movementX: 20,
			movementY: 10,
			buttons: 1,
			altKey: false,
			stopPropagation: false,
		};
		events.dispatch('codeBlockPointerMove', event);
		return event;
	};
	const release = () => events.dispatch('codeBlockPointerUp');
	const menuItems = async () => {
		events.dispatch('openSubMenu', { menu: 'codeBlockMenu', payload: { codeBlock: block } });
		await Promise.resolve();
		await Promise.resolve();
		return state.contextMenu.items.filter(item => item.title === 'Save slider values to code');
	};
	return {
		state,
		store,
		block,
		compiled,
		initialRevision,
		memory,
		getMemory,
		memoryViews,
		events,
		renderRegistry,
		draw,
		write,
		render,
		point,
		press,
		move,
		release,
		menuItems,
		dispose,
	};
}

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

describe('slider plugin', () => {
	it('refreshes memory bindings after compilation without resubmitting source-owned layout contributions', async () => {
		const test = await setup(source, false);
		const createContribution = vi.spyOn(test.store.layout, 'createContribution');
		cleanups.push(
			createSliderPlugin({ getMemory: test.getMemory, writeMemory: test.write }).setup({
				store: test.store,
				events: test.events,
				menus: test.store.menus,
				layout: test.store.layout,
				loading: test.store.loading,
				renderRegistry: test.renderRegistry,
			})
		);
		expect(createContribution).toHaveBeenCalledOnce();
		const update = vi.spyOn(createContribution.mock.results[0].value, 'update');
		setGridSize(test.state, test.events, { ...TEST_GRID_SIZE, vGrid: TEST_GRID_SIZE.vGrid + 2 });
		expect(update).toHaveBeenCalledWith(test.block, {
			verticalSpaceAfterSourceLine: [{ sourceLineIndex: 2, heightInRows: 2 }],
		});
		update.mockClear();

		const replacement = await compileProject(
			parseProjectSource(['8f4e/v1', 'entry main', ...source, 'entryEnd'].join('\n')),
			{ cache: test.compiled.cache, startingMemoryAllocationUnitAddress: 32 }
		);
		const address = replacement.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
		expect(address).not.toBe(test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress);
		test.store.set('compiler.result', { ...replacement, inputRevision: test.state.compilerInputRevision });
		expect(update).not.toHaveBeenCalled();
		test.press(0.75);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: address * 4, valueType: 'float32' }, 0.75);
	});
	it('writes fixed references to the backing module and saves its defaults', async () => {
		const test = await setup([
			'module source',
			'float gain 0.25',
			'moduleEnd',
			'module controls',
			'float& gain &source:gain',
			'; @slider gain 0 1 0.01',
			'moduleEnd',
		]);
		test.press(0.75);
		test.release();
		const target = test.compiled.memoryPlan.modules.source.memory.gain;
		expect(test.write).toHaveBeenLastCalledWith(
			{ byteAddress: target.allocationUnitAddress * 4, valueType: 'float32' },
			0.75
		);
		await test.menuItems();
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		const sourceBlock = test.state.project.activeLevel.blocks.find(block => block.name === 'source')!;
		expect(sourceBlock.code).toContain('float gain 0.75');
		expect(test.block.code).toContain('float& gain &source:gain');
	});
	it('reserves two rows and draws current runtime values with a two-row handle', async () => {
		const test = await setup();
		const memory = test.compiled.memoryPlan.modules.controls.memory.gain;
		test.memoryViews.float32[memory.allocationUnitAddress] = 0.5;
		test.render();
		expect(test.block.gaps.get(2)).toEqual({ size: 2 });
		const x = (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.startGroup).toHaveBeenCalledWith(x, 48);
		expect(test.draw.drawFill).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.surfaceRaised2, test.block.width - x, 32);
		expect(vi.mocked(test.draw.drawGlyphs).mock.calls.map(call => call[1])).toEqual([0, 16]);
	});
	it('only draws and handles input for sliders on visible source lines', async () => {
		const sliderLine = 3;
		const test = await setup([
			'module controls',
			'float gain 0.25',
			'; @hide',
			'; @slider &gain 0 1 0.01',
			'; @pos 40 20',
			'moduleEnd',
		]);
		test.store.set('project.activeLevel.selectedBlock', test.block);
		test.store.set('project.activeLevel.selectedBlock', undefined);
		expect(test.block.displayModel.sourceLineIndexToDisplayRow[sliderLine]).toBeUndefined();
		expect(test.block.gaps.size).toBe(0);

		test.render();
		expect.soft(test.draw.drawFill).not.toHaveBeenCalled();
		test.events.dispatch('pointerdown', {
			x: test.block.x + (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid - test.state.viewport.x + 1,
			y: test.block.y + test.block.height - test.state.viewport.y,
			buttons: 1,
			altKey: false,
			stopPropagation: false,
		});
		expect.soft(test.write).not.toHaveBeenCalled();
		test.events.dispatch('pointerup');

		test.store.set('project.activeLevel.selectedBlock', test.block);
		expect(test.block.gaps.get(sliderLine)).toEqual({ size: 2 });
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalled();
		test.press(0.75, sliderLine);
		expect(test.write).toHaveBeenLastCalledWith(
			{
				byteAddress: test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress * 4,
				valueType: 'float32',
			},
			0.75
		);
	});
	it.each([true, false])(
		'drags through pointer events without moving blocks or viewport, editing=%s',
		async editing => {
			const test = await setup();
			test.store.set('editorMode', editing ? 'edit' : 'view');
			const original = [...test.block.code];
			const viewport = { x: test.state.viewport.x, y: test.state.viewport.y };
			const blockPosition = { x: test.block.x, y: test.block.y };
			test.events.dispatch('pointerdown', { ...test.point(0.25), buttons: 1, altKey: false, stopPropagation: false });
			expect(test.state.project.draggedCodeBlock).toBeUndefined();
			expect(test.move(0.75).stopPropagation).toBe(true);
			expect(test.write).toHaveBeenLastCalledWith(
				{
					byteAddress: test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress * 4,
					valueType: 'float32',
				},
				0.75
			);
			expect({ x: test.state.viewport.x, y: test.state.viewport.y }).toEqual(viewport);
			expect({ x: test.block.x, y: test.block.y }).toEqual(blockPosition);
			expect(test.block.code).toEqual(original);
			expect(test.state.compilerInputRevision).toBe(test.initialRevision);
			test.release();
			test.write.mockClear();
			test.move(0.5);
			expect(test.write).not.toHaveBeenCalled();
		}
	);
	it.each([
		{ type: 'int', range: '100 0', left: 100, middle: 50, right: 0, integer: true },
		{ type: 'float', range: '1 -1 0.25', left: 1, middle: 0, right: -1, integer: false },
	])(
		'preserves descending $type ranges while clicking and dragging',
		async ({ type, range, left, middle, right, integer }) => {
			const test = await setup([
				'module controls',
				`${type} gain 0`,
				`; @slider &gain ${range}`,
				'; @pos 40 20',
				'moduleEnd',
			]);
			const address = test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
			const values = integer ? test.memoryViews.int32 : test.memoryViews.float32;

			test.press(0);
			expect(values[address]).toBe(left);
			expect(test.move(0.5).stopPropagation).toBe(true);
			expect(values[address]).toBe(middle);
			test.press(1);
			expect(values[address]).toBe(right);
			test.move(-1);
			expect(values[address]).toBe(left);
			test.move(2);
			expect(values[address]).toBe(right);
			expect(test.write).toHaveBeenLastCalledWith(
				{ byteAddress: address * 4, valueType: integer ? 'int32' : 'float32' },
				right
			);
		}
	);
	it('clamps dragging outside the control and snaps to the declared step', async () => {
		const test = await setup(
			source.map(line => line.replace('float gain 0.25', 'int gain 0').replace('0 1 0.01', '-100 100 5'))
		);
		test.press(0.47);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, -5);
		test.move(-1);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, -100);
		test.move(2);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'int32' }, 100);
	});
	it('gives an open context menu pointer movement before an active slider drag', async () => {
		const test = await setup();
		test.events.dispatch('pointerdown', { ...test.point(0.25), buttons: 1, altKey: false, stopPropagation: false });
		test.events.dispatch('contextmenu', { ...test.point(0.25), buttons: 3, stopPropagation: false });
		await Promise.resolve();
		await Promise.resolve();
		expect(test.state.contextMenu.open).toBe(true);
		test.write.mockClear();
		const move = {
			x: test.state.contextMenu.x - test.state.viewport.x + 1,
			y: test.state.contextMenu.y - test.state.viewport.y + test.state.viewport.hGrid + 1,
			movementX: 0,
			movementY: 16,
			buttons: 3,
			altKey: false,
			stopPropagation: false,
		};
		test.events.dispatch('pointermove', move);
		expect(move.stopPropagation).toBe(true);
		expect(test.write).not.toHaveBeenCalled();
	});
	it.each([
		{ type: 'int', max: 127, integer: true },
		{ type: 'float', max: 1, integer: false },
	])('uses the default range for $type storage', async ({ type, max, integer }) => {
		const test = await setup(['module controls', `${type} gain 0`, '; @slider &gain', '; @pos 40 20', 'moduleEnd']);
		test.press(1);
		expect(test.write).toHaveBeenLastCalledWith(
			{ byteAddress: expect.any(Number), valueType: integer ? 'int32' : 'float32' },
			max
		);
	});
	it('preserves supplied range bounds when only the upper bound is omitted', async () => {
		const test = await setup(['module controls', 'float gain 0', '; @slider &gain -1', '; @pos 40 20', 'moduleEnd']);
		test.press(0);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, -1);
		test.press(1);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, 1);
	});
	it('places multiple sliders after preceding spacing and reacts to source edits', async () => {
		const test = await setup([...source.slice(0, -1), '; @slider &gain 0 2', 'moduleEnd']);
		test.render();
		expect(vi.mocked(test.draw.startGroup).mock.calls.map(call => call[1])).toEqual([48, 112]);
		test.press(1, 4);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, 2);
		test.store.projectTransactions.apply({
			updates: [{ codeBlock: test.block, code: test.block.code.filter(line => !line.includes('@slider')) }],
		});
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(test.block.gaps.size).toBe(0);
		expect(await test.menuItems()).toEqual([]);
	});
	it('ignores unresolved memory and points outside a slider', async () => {
		const unresolved = await setup(source.map(line => line.replace('&gain', '&missing')));
		unresolved.render();
		unresolved.press();
		expect(unresolved.draw.drawFill).not.toHaveBeenCalled();
		expect(unresolved.write).not.toHaveBeenCalled();
		const test = await setup();
		test.events.dispatch('codeBlockPointerDown', { codeBlock: test.block, x: -100, y: -100 });
		expect(test.write).not.toHaveBeenCalled();
	});
	it('hit-tests with a shifted viewport', async () => {
		const test = await setup();
		test.state.viewport.x = 27;
		test.state.viewport.y = 39;
		test.press(0.75);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: expect.any(Number), valueType: 'float32' }, 0.75);
	});
	it('saves through its menu target, publishes source edits, and advances compilation only for changes', async () => {
		const test = await setup();
		test.press(0.7);
		const projectRevision = test.state.projectChange.revision;
		const item = (await test.menuItems())[0];
		expect(item).toMatchObject({
			title: expect.stringContaining('Save slider values to code'),
			action: 'saveSliderValuesToCode',
			payload: { codeBlock: test.block },
		});
		const observed: string[][] = [];
		test.store.subscribe('compilerInputRevision', () => observed.push([...test.block.code]));
		test.state.project.activeLevel.selectedBlock = undefined;
		test.events.dispatch(item.action!, item.payload);
		expect(test.block.code).toContain('float gain 0.7');
		expect(test.state.compilerInputRevision).toBe(test.initialRevision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
		expect(observed).toEqual([test.block.code]);
		test.events.dispatch(item.action!, item.payload);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
	});
	it('uses the selected block for a save action without a target', async () => {
		const test = await setup();
		test.press(0.5);
		test.state.project.activeLevel.selectedBlock = test.block;
		test.events.dispatch('saveSliderValuesToCode');
		expect(test.block.code).toContain('float gain 0.5');
	});
	it('hides saving in view mode and disables it without readable memory', async () => {
		const test = await setup();
		test.press();
		test.state.editorMode = 'view';
		expect(await test.menuItems()).toEqual([]);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.state.compilerInputRevision).toBe(test.initialRevision);
		test.state.editorMode = 'edit';
		test.getMemory.mockReturnValue(null);
		expect(await test.menuItems()).toContainEqual({ title: 'Save slider values to code', disabled: true });
	});
	it('resolves group aliases to their backing storage and saves into the original module', async () => {
		const test = await setup(
			[
				'group audio',
				'expose gain &voice:level',
				'; @slider &gain 0 1 0.01',
				'; @pos 40 20',
				'entry main',
				'module voice',
				'float level 0.25',
				'moduleEnd',
				'entryEnd',
				'groupEnd',
			],
			true,
			'audio'
		);
		const original = [...test.block.code];
		test.press(0.8);
		test.release();
		expect(
			test.memoryViews.float32[test.compiled.memoryPlan.modules['audio/voice'].memory.level.allocationUnitAddress]
		).toBeCloseTo(0.8);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.block.childLevel!.blocks.find(block => block.name === 'voice')!.code).toContain('float level 0.8');
		expect(test.block.code).toEqual(original);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision + 1);
	});
	it('rebinds to replacement compiler metadata and drops unresolved aliases', async () => {
		const test = await setup(
			[
				'group audio',
				'expose gain &voice:level',
				'; @slider &gain',
				'; @pos 40 20',
				'entry main',
				'module voice',
				'float level 0.25',
				'moduleEnd',
				'entryEnd',
				'entry main',
				'module other',
				'int level 0',
				'moduleEnd',
				'entryEnd',
				'groupEnd',
			],
			true,
			'audio'
		);
		const target = test.compiled.memoryPlan.modules['audio/other'].memory.level;
		const layoutsChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutsChanged);
		test.store.set('compiler.result.projectMemoryExposuresByGroupPath', {
			audio: [
				{
					...test.compiled.projectMemoryExposuresByGroupPath.audio[0],
					targetModuleId: 'audio/other',
					targetMemory: target,
				},
			],
		});
		expect(layoutsChanged).not.toHaveBeenCalled();
		test.press(1);
		expect(test.write).toHaveBeenLastCalledWith(
			{ byteAddress: target.allocationUnitAddress * 4, valueType: 'int32' },
			127
		);
		test.store.set('compiler.result.projectMemoryExposuresByGroupPath', {});
		test.write.mockClear();
		test.render();
		test.press();
		expect(test.write).not.toHaveBeenCalled();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
	});
	it('writes float64 slider clicks and drags to runtime memory', async () => {
		const test = await setup([
			'module controls',
			'int before 37',
			'float64 gain 0.25',
			'; @slider &gain 0 1 0.01',
			'int after 91',
			'moduleEnd',
		]);
		const { instance } = await WebAssembly.instantiate(new Uint8Array(test.compiled.codeBuffer), {
			host: { memory: test.memory },
		});
		(instance.exports.initDefaults as () => void)();
		const { before, gain, after } = test.compiled.memoryPlan.modules.controls.memory;
		const index = gain.byteAddress / 8;
		expect(test.memoryViews.float64[index]).toBe(0.25);

		test.press(0.75, 3);
		expect(test.write).toHaveBeenCalledExactlyOnceWith({ byteAddress: gain.byteAddress, valueType: 'float64' }, 0.75);
		expect(test.memoryViews.float64[index]).toBe(0.75);
		test.move(0.33);
		test.release();
		expect(test.write).toHaveBeenCalledTimes(2);
		expect(test.write).toHaveBeenLastCalledWith({ byteAddress: gain.byteAddress, valueType: 'float64' }, 0.33);
		expect(test.memoryViews.float64[index]).toBe(0.33);
		expect(test.memoryViews.int32[before.allocationUnitAddress]).toBe(37);
		expect(test.memoryViews.int32[after.allocationUnitAddress]).toBe(91);

		test.render();
		const { vGrid, hGrid } = test.state.viewport;
		const width = test.point(1).x - test.point(0).x;
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			Math.floor(0.33 * (width - vGrid)),
			0,
			PALETTE_INDICES.lightBase,
			vGrid,
			2 * hGrid
		);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.block.code).toContain('float64 gain 0.33');
	});
	it('uses integer storage even when a slider has fractional range bounds', async () => {
		const test = await setup(['module controls', 'int gain 1', '; @slider &gain 0 5.5', 'moduleEnd']);
		const gain = test.compiled.memoryPlan.modules.controls.memory.gain;
		test.press(0.5);
		expect(test.write).toHaveBeenCalledExactlyOnceWith({ byteAddress: gain.byteAddress, valueType: 'int32' }, 2.75);
		expect(test.memoryViews.int32[gain.allocationUnitAddress]).toBe(2);
	});
	it('saves from the live buffer after the host replaces memory', async () => {
		const test = await setup(source.map(line => line.replace('float gain 0.25', 'float64 gain 0.0')));
		const memory = test.compiled.memoryPlan.modules.controls.memory.gain;
		const index = memory.byteAddress / 8;
		test.memoryViews.float64[index] = 0.25;
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalled();
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.block.code).toContain('float64 gain 0.25');

		const replacement = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
		new Float64Array(replacement.buffer)[index] = 0.75;
		test.getMemory.mockReturnValue(replacement);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.block.code).toContain('float64 gain 0.75');
		expect(test.memoryViews.float64[index]).toBe(0.25);
	});
	it('keeps editor instances isolated and omits the feature without installation', async () => {
		const first = await setup();
		const second = await setup();
		const bare = await setup(source, false);
		first.press(0.8);
		expect(second.write).not.toHaveBeenCalled();
		bare.press();
		bare.render();
		expect(bare.write).not.toHaveBeenCalled();
		expect(bare.draw.drawFill).not.toHaveBeenCalled();
		expect(bare.block.gaps.size).toBe(0);
		expect(await bare.menuItems()).toEqual([]);
	});
	it('disposes an active drag, directive, drawer, and save action', async () => {
		const test = await setup();
		test.press();
		test.dispose();
		test.write.mockClear();
		test.move(0.8);
		test.press(0.8);
		test.render();
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.write).not.toHaveBeenCalled();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
		expect(await test.menuItems()).toEqual([]);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision);
		test.store.projectTransactions.apply({
			updates: [{ codeBlock: test.block, code: [...test.block.code, '; edited after disposal'] }],
		});
		expect(test.block.gaps.size).toBe(0);
	});
});
