import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import {
	claimGapFocus,
	dispatchFocusedGapKeyDown,
	displayRowToGridRow,
	setGridSize,
	setSourceCaret,
} from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { FocusedGapKeyDownEvent, MemoryWriter } from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import { createSliderPlugin } from './index';

const source = ['module controls', 'float gain 0.25', '; @slider &gain 0 1 0.01', '; @pos 40 20', 'moduleEnd'];

async function setup(code = source, installed = true, name = 'controls') {
	const getMemory = vi.fn<() => WebAssembly.Memory | null>(() => null);
	const write = vi.fn<MemoryWriter>();
	const fixture = await setupCompiledBlockTest(code, {
		blockName: name,
		plugin: installed
			? ({ memory }) => {
					getMemory.mockReturnValue(memory);
					return createSliderPlugin({ getMemory, writeMemory: write });
				}
			: undefined,
	});
	const { block, state, events, dispatchAsync, memoryViews } = fixture;
	getMemory.mockReturnValue(fixture.memory);
	write.mockImplementation(({ byteAddress, valueType }, value) => {
		const view = memoryViews[valueType];
		view[byteAddress / view.BYTES_PER_ELEMENT] = value;
	});
	const initialRevision = state.compilerInputRevision;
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
	const key = (focusTarget: symbol, key: string, modifiers: Partial<FocusedGapKeyDownEvent> = {}) => {
		const event: FocusedGapKeyDownEvent = {
			codeBlock: block,
			focusTarget,
			key,
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			leaveFocus: vi.fn(),
			...modifiers,
		};
		events.dispatch('focusedGapKeyDown', event);
		return event;
	};
	const menuItems = async () => {
		await dispatchAsync('openSubMenu', { menu: 'codeBlockMenu', payload: { codeBlock: block } });
		return state.contextMenu.items.filter(item => item.title === 'Save slider values to code');
	};
	return {
		...fixture,
		initialRevision,
		getMemory,
		write,
		point,
		press,
		move,
		release,
		key,
		menuItems,
	};
}

describe('slider plugin', () => {
	it('adjusts only the addressed slider from live memory using its step without editing source', async () => {
		const test = await setup([
			'module controls',
			'float gain 0.25',
			'int other 5',
			'; @slider &gain 0 1 0.01',
			'; @slider &other 0 10',
			'moduleEnd',
		]);
		const [gain, other] = test.block.gaps.map(gap => gap.focusTarget!);
		expect(gain).not.toBe(other);
		const revision = test.state.projectChange.revision;
		const memory = test.compiled.memoryPlan.modules.controls.memory;
		test.key(gain, 'ArrowRight');
		expect(test.memoryViews.float32[memory.gain.allocationUnitAddress]).toBeCloseTo(0.26);
		test.key(gain, 'ArrowLeft');
		expect(test.memoryViews.float32[memory.gain.allocationUnitAddress]).toBeCloseTo(0.25);
		test.key(other, 'ArrowRight');
		expect(test.memoryViews.int32[memory.other.allocationUnitAddress]).toBe(6);
		test.memoryViews.int32[memory.other.allocationUnitAddress] = 10;
		test.key(other, 'ArrowRight');
		expect(test.memoryViews.int32[memory.other.allocationUnitAddress]).toBe(10);
		expect(test.key(gain, 'ArrowDown').leaveFocus).toHaveBeenCalledExactlyOnceWith('down');
		expect(test.key(gain, 'ArrowUp').leaveFocus).toHaveBeenCalledExactlyOnceWith('up');
		expect(test.key(gain, 'Escape').leaveFocus).toHaveBeenCalledOnce();
		test.write.mockClear();
		test.key(gain, 'ArrowRight', { ctrlKey: true });
		test.key(Symbol(), 'ArrowRight');
		expect(test.write).not.toHaveBeenCalled();
		expect(test.key(Symbol(), 'ArrowDown').leaveFocus).not.toHaveBeenCalled();
		expect(test.state.projectChange.revision).toBe(revision);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision);
	});

	it.each([
		{ start: 0, end: 1, lastStep: 0.9 },
		{ start: 1, end: 0, lastStep: 0.1 },
	])('treats the off-step endpoint in a $start to $end range as one stop', async ({ start, end, lastStep }) => {
		const test = await setup(['module controls', 'float gain 0.5', `; @slider &gain ${start} ${end} 0.3`, 'moduleEnd']);
		const focusTarget = test.block.gaps[0].focusTarget!;
		const address = test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
		const values = test.memoryViews.float32;
		test.press(1);
		expect(values[address]).toBe(end);
		test.release();
		test.key(focusTarget, 'ArrowLeft');
		expect(values[address]).toBeCloseTo(lastStep);
		test.key(focusTarget, 'ArrowRight');
		expect(values[address]).toBe(end);
	});

	it('retains the focused slider handle across layout and source reordering, and clears it when removed', async () => {
		const test = await setup([
			'module controls',
			'float gain 0.25',
			'int other 5',
			'; @slider &gain',
			'; @slider &other',
			'moduleEnd',
		]);
		const [gain, other] = test.block.gaps.map(gap => gap.focusTarget!);
		test.store.set('project.activeLevel.selectedBlock', test.block);
		claimGapFocus(test.store, test.block, gain);
		setGridSize(test.state, test.events, { ...TEST_GRID_SIZE, vGrid: 10 });
		expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: gain });
		test.update([
			'module controls',
			'float gain 0.25',
			'int other 5',
			'; @slider &other',
			'; @slider &gain',
			'moduleEnd',
		]);
		expect(test.block.gaps.map(gap => gap.focusTarget)).toEqual([other, gain]);
		expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: gain });
		test.update(test.block.code.filter(line => line !== '; @slider &gain'));
		expect(test.block.focus.kind).toBe('source');
		expect(test.block.gaps[0].focusTarget).toBe(other);
	});

	it('claims focus for the clicked slider without keeping a source caret', async () => {
		const test = await setup([
			'module controls',
			'float gain 0.25',
			'float mix 0.5',
			'; @slider &gain 0 1 0.1',
			'; @slider &mix 0 1 0.1',
			'; @hide',
			'moduleEnd',
		]);
		const [gain, mix] = test.block.gaps.map(gap => gap.focusTarget!);
		const otherBlock = test.state.project.activeLevel.blocks.find(block => block !== test.block)!;
		test.store.set('project.activeLevel.selectedBlock', otherBlock);
		setSourceCaret(test.store, 0, 3);
		const revision = test.state.projectChange.revision;
		test.press(0.5, 3);
		expect(test.state.project.activeLevel.selectedBlock).toBe(test.block);
		expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: gain });
		expect(test.block.focus).toMatchObject({ kind: 'gap', sourceLineIndex: 3, visualColumn: 3 });
		expect(test.block.focus).not.toHaveProperty('row');
		test.release();
		expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: gain });
		const onFocus = vi.fn();
		test.store.subscribe('project.activeLevel.selectedBlock.focus', onFocus);
		test.press(0.5, 3);
		test.release();
		expect(onFocus).not.toHaveBeenCalled();
		test.events.dispatch('pointerdown', {
			...test.point(0.5, 4),
			movementX: 0,
			movementY: 0,
			buttons: 1,
			stopPropagation: false,
			canvasWidth: test.state.viewport.width,
			canvasHeight: test.state.viewport.height,
			altKey: false,
		});
		test.release();
		expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: mix });
		expect(test.block.focus).toMatchObject({ kind: 'gap', sourceLineIndex: 4, visualColumn: 3 });
		expect(test.block.focus).not.toHaveProperty('row');
		const memory = test.compiled.memoryPlan.modules.controls.memory;
		test.key(mix, 'ArrowRight');
		expect(test.memoryViews.float32[memory.mix.allocationUnitAddress]).toBeCloseTo(0.6);
		expect(test.memoryViews.float32[memory.gain.allocationUnitAddress]).toBeCloseTo(0.5);
		dispatchFocusedGapKeyDown(test.store, test.events, {
			key: 'Escape',
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
		});
		expect(test.block.focus).toMatchObject({ kind: 'source', row: 4, col: 3 });
		expect(test.state.projectChange.revision).toBe(revision);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision);
	});

	it('uses a one-percent step for float sliders without an explicit step', async () => {
		const test = await setup(['module controls', 'float gain 0.25', '; @slider &gain 0 2', 'moduleEnd']);
		const focusTarget = test.block.gaps[0].focusTarget!;
		test.key(focusTarget, 'ArrowRight');
		const memory = test.compiled.memoryPlan.modules.controls.memory.gain;
		expect(test.memoryViews.float32[memory.allocationUnitAddress]).toBeCloseTo(0.27);
	});

	it('moves toward the displayed end of a descending range and leaves unresolved sliders', async () => {
		const test = await setup([
			'module controls',
			'int gain 5',
			'; @slider &gain 10 0',
			'; @slider &missing',
			'moduleEnd',
		]);
		const [gain, missing] = test.block.gaps.map(gap => gap.focusTarget!);
		const memory = test.compiled.memoryPlan.modules.controls.memory.gain;
		test.key(gain, 'ArrowRight');
		expect(test.memoryViews.int32[memory.allocationUnitAddress]).toBe(4);
		test.key(gain, 'ArrowLeft');
		expect(test.memoryViews.int32[memory.allocationUnitAddress]).toBe(5);
		expect(test.key(missing, 'ArrowDown').leaveFocus).toHaveBeenCalledExactlyOnceWith('down');
	});

	it('refreshes memory bindings after compilation without resubmitting source-owned layout contributions', async () => {
		const test = await setup(source, false);
		const createContribution = vi.spyOn(test.store.layout, 'createContribution');
		test.install(createSliderPlugin({ getMemory: test.getMemory, writeMemory: test.write }));
		expect(createContribution).toHaveBeenCalledOnce();
		const update = vi.spyOn(createContribution.mock.results[0].value, 'update');
		setGridSize(test.state, test.events, { ...TEST_GRID_SIZE, vGrid: TEST_GRID_SIZE.vGrid + 2 });
		expect(update).toHaveBeenCalledWith(test.block, {
			gaps: [{ sourceLineIndex: 2, heightInRows: 2, focusTarget: expect.any(Symbol) }],
		});
		update.mockClear();

		const { compiled: replacement, inputRevision } = await compileCurrentProject(test.state, {
			startingMemoryAllocationUnitAddress: 32,
		});
		const address = replacement.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
		expect(address).not.toBe(test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress);
		test.publishCompileResult(replacement, inputRevision);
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
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(2);
		const x = (test.block.lineNumberColumnWidth + 2) * test.state.viewport.vGrid;
		expect(test.draw.startGroup).toHaveBeenCalledWith(x, 48);
		expect(test.draw.drawFill).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.surfaceRaised2, test.block.width - x, 32);
		expect(vi.mocked(test.draw.drawGlyphs).mock.calls.map(call => call[1])).toEqual([0, 16]);
	});
	it('hits independently positioned sliders with another contribution on the same row', async () => {
		const test = await setup([
			'module controls',
			'float gain 0.25',
			'float mix 0.5',
			'; @slider &gain 0 1',
			'; @slider &mix 0 1',
			'moduleEnd',
		]);
		const other = test.store.layout.createContribution({ order: -1 });
		other.update(test.block, { gaps: [{ sourceLineIndex: 4, heightInRows: 1 }] });
		expect(test.block.gaps.map(gap => [gap.startGridRow, gap.heightInRows])).toEqual([
			[4, 2],
			[7, 1],
			[8, 2],
		]);
		test.render();
		const { hGrid } = test.state.viewport;
		expect(vi.mocked(test.draw.startGroup).mock.calls.map(([, y]) => y)).toEqual([4 * hGrid, 8 * hGrid]);
		const { x } = test.point(0.75, 4);
		const y = test.block.y - test.state.viewport.y + 8 * hGrid;
		test.events.dispatch('codeBlockPointerDown', { codeBlock: test.block, x, y });
		test.release();
		expect(test.write).toHaveBeenCalledOnce();
		expect(test.write).toHaveBeenCalledWith(
			{ byteAddress: test.compiled.memoryPlan.modules.controls.memory.mix.byteAddress, valueType: 'float32' },
			0.75
		);
		other.dispose();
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
		expect(test.block.gaps.length).toBe(0);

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
		expect(test.block.gaps.find(gap => gap.displayRow === sliderLine)?.heightInRows).toBe(2);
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
	it.each(['view', 'edit'] as const)(
		'focuses and drags through pointer events without moving blocks or viewport in %s mode',
		async mode => {
			const test = await setup();
			test.store.set('editorMode', mode);
			const original = [...test.block.code];
			const viewport = { x: test.state.viewport.x, y: test.state.viewport.y };
			const blockPosition = { x: test.block.x, y: test.block.y };
			test.events.dispatch('pointerdown', { ...test.point(0.25), buttons: 1, altKey: false, stopPropagation: false });
			expect(test.state.project.draggedCodeBlock).toBeUndefined();
			expect(test.state.project.activeLevel.selectedBlock).toBe(test.block);
			expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: test.block.gaps[0].focusTarget });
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
			expect(test.block.focus).toMatchObject({ kind: 'gap', focusTarget: test.block.gaps[0].focusTarget });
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
		await test.dispatchAsync('contextmenu', { ...test.point(0.25), buttons: 3, stopPropagation: false });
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
		expect(test.block.gaps.length).toBe(0);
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
		test.store.set('project.activeLevel.selectedBlock', undefined);
		test.events.dispatch(item.action!, item.payload);
		expect(test.block.code).toContain('float gain 0.7');
		expect(test.state.compilerInputRevision).toBe(test.initialRevision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
		expect(observed).toEqual([test.block.code]);
		test.events.dispatch(item.action!, item.payload);
		expect(test.state.compilerInputRevision).toBe(test.initialRevision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
	});

	it.each([
		{ range: '0 0.94', position: 1 },
		{ range: '0.94 0', position: 0 },
	])('preserves the clicked off-step endpoint when saving a $range slider', async ({ range, position }) => {
		const test = await setup([
			'module controls',
			'float gain 0.0',
			`; @slider &gain ${range} 0.3`,
			'; @pos 40 20',
			'moduleEnd',
		]);
		test.events.dispatch('pointerdown', {
			...test.point(position),
			movementX: 0,
			movementY: 0,
			buttons: 1,
			stopPropagation: false,
			canvasWidth: test.state.viewport.width,
			canvasHeight: test.state.viewport.height,
			altKey: false,
		});
		test.events.dispatch('pointerup');
		const address = test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
		expect(test.memoryViews.float32[address]).toBe(Math.fround(0.94));
		const [item] = await test.menuItems();
		test.events.dispatch(item.action!, item.payload);
		expect(test.block.code).toContain('float gain 0.94');
	});

	it.each([
		{ range: '0.04 0.94', position: 1 / 3, saved: 0.34 },
		{ range: '0.94 0.04', position: 1 / 3, saved: 0.64 },
	])('preserves the clicked interior stop when saving a $range slider', async ({ range, position, saved }) => {
		const test = await setup([
			'module controls',
			'float gain 0.04',
			`; @slider &gain ${range} 0.3`,
			'; @pos 40 20',
			'moduleEnd',
		]);
		test.events.dispatch('pointerdown', {
			...test.point(position),
			movementX: 0,
			movementY: 0,
			buttons: 1,
			stopPropagation: false,
			canvasWidth: test.state.viewport.width,
			canvasHeight: test.state.viewport.height,
			altKey: false,
		});
		test.events.dispatch('pointerup');
		const address = test.compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
		expect(test.memoryViews.float32[address]).toBe(Math.fround(saved));
		const [item] = await test.menuItems();
		test.events.dispatch(item.action!, item.payload);
		expect(test.block.code).toContain(`float gain ${saved}`);
	});

	it('preserves trailing directives after a quoted default when saving through the menu action', async () => {
		const test = await setup([
			'module controls',
			'int gate "A;B" ; @watch',
			'; @slider &gate 0 100 1',
			'; @pos 40 20',
			'moduleEnd',
		]);
		test.press(0.42);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });

		expect(test.block.code).toContain('int gate 42 ; @watch');
		expect(test.block.code).not.toContain('int gate 42 ;B" ; @watch');
	});
	it('uses the selected block for a save action without a target', async () => {
		const test = await setup();
		test.press(0.5);
		test.events.dispatch('saveSliderValuesToCode');
		expect(test.block.code).toContain('float gain 0.5');
	});
	it('hides saving in view mode and disables it without readable memory', async () => {
		const test = await setup();
		test.press();
		test.store.set('editorMode', 'view');
		expect(await test.menuItems()).toEqual([]);
		test.events.dispatch('saveSliderValuesToCode', { codeBlock: test.block });
		expect(test.state.compilerInputRevision).toBe(test.initialRevision);
		test.store.set('editorMode', 'edit');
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
		expect(bare.block.gaps.length).toBe(0);
		expect(await bare.menuItems()).toEqual([]);
	});
	it('disposes an active drag, directive, drawer, and save action', async () => {
		const test = await setup();
		test.press();
		test.uninstall();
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
		expect(test.block.gaps.length).toBe(0);
	});
});
