import { createMemoryViewManager } from '@8f4e/editor-core';
import { setupSourceBlocksTest } from '@8f4e/editor-plugin-testing/program';
import { prepareDeclarationRead } from '@8f4e/editor-state/memory';
import { describe, expect, it } from 'vitest';
import { getSliderDefaultEdits, type SaveableSlider } from './saveDefaults';

function createMemoryViews(values: Record<number, { type: 'int32' | 'float32' | 'float64'; value: number }>) {
	const { memoryViews } = createMemoryViewManager(new ArrayBuffer(64));
	for (const [address, entry] of Object.entries(values)) {
		const view = memoryViews[entry.type];
		view[Number(address) / view.BYTES_PER_ELEMENT] = entry.value;
	}
	return memoryViews;
}

describe('save slider default values to code', () => {
	it('updates scalar memory defaults from runtime slider values', () => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float foo 1.3',
			'int bar 1',
			'; @slider &foo',
			'; @slider &bar',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1,
			},
			{
				moduleId: 'synth',
				memoryName: 'bar',
				target: { byteAddress: 20, valueType: 'int32' },
				read: prepareDeclarationRead({ byteAddress: 20, elementWordSize: 4, isInteger: true, isUnsigned: false }),
				min: 0,
				max: 127,
			},
		];

		const memory = createMemoryViews({
			16: { type: 'float32', value: 0.75 },
			20: { type: 'int32', value: 7 },
		});

		const edits = getSliderDefaultEdits(state, sliders, memory);
		expect(edits).toEqual([
			{
				codeBlock,
				code: ['module synth', 'float foo 0.75', 'int bar 7', '; @slider &foo', '; @slider &bar', 'moduleEnd'],
			},
		]);
		expect(edits[0].codeBlock).toBe(codeBlock);
	});

	it('adds missing scalar defaults and preserves inline comments', () => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float gain ; @slider &gain 0 1 0.01',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 32, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 32, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1,
				step: 0.01,
			},
		];

		const memory = createMemoryViews({ 32: { type: 'float32', value: 1 } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float gain 1.0 ; @slider &gain 0 1 0.01', 'moduleEnd'] },
		]);
	});

	it('rounds float32 values according to the slider step', () => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float gain 0.0',
			'; @slider &gain 0 1 0.01',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1,
				step: 0.01,
			},
		];

		const memory = createMemoryViews({ 16: { type: 'float32', value: 0.699999988079071 } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float gain 0.7', '; @slider &gain 0 1 0.01', 'moduleEnd'] },
		]);
	});

	it('rounds a live float64 value according to the slider step', () => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float64 phase 0.0',
			'; @slider &phase 0 4 0.001',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'phase',
				target: { byteAddress: 16, valueType: 'float64' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 8, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 4,
				step: 0.001,
			},
		];

		const memory = createMemoryViews({ 16: { type: 'float64', value: Math.PI } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float64 phase 3.142', '; @slider &phase 0 4 0.001', 'moduleEnd'] },
		]);
	});

	it.each([
		{ value: Math.fround(0.34), saved: '0.34' },
		{ value: Math.fround(0.64), saved: '0.64' },
		{ value: Math.fround(0.04), saved: '0.04' },
		{ value: Math.fround(0.94), saved: '0.94' },
	])('preserves offset-range stop $saved when saving defaults', ({ value, saved }) => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float gain 0.0',
			'; @slider &gain 0.04 0.94 0.3',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0.04,
				max: 0.94,
				step: 0.3,
			},
		];

		const memory = createMemoryViews({ 16: { type: 'float32', value } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', `float gain ${saved}`, '; @slider &gain 0.04 0.94 0.3', 'moduleEnd'] },
		]);
	});

	it('saves the configured stop instead of its float32 readback noise', () => {
		const { state, block: codeBlock } = setupSourceBlocksTest([
			'module synth',
			'float gain 0.0',
			'; @slider &gain 0 1.123456789 0.1',
			'moduleEnd',
		]);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1.123456789,
				step: 0.1,
			},
		];

		const memory = createMemoryViews({ 16: { type: 'float32', value: Math.fround(0.1) } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float gain 0.1', '; @slider &gain 0 1.123456789 0.1', 'moduleEnd'] },
		]);
	});

	it('skips sliders when runtime memory cannot be read', () => {
		const { state } = setupSourceBlocksTest(['module synth', 'float foo 1.3', '; @slider &foo', 'moduleEnd']);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1,
			},
		];

		const { memoryViews } = createMemoryViewManager(new ArrayBuffer(0));
		expect(getSliderDefaultEdits(state, sliders, memoryViews)).toEqual([]);
	});

	it('skips sliders without a matching named scalar declaration', () => {
		const { state } = setupSourceBlocksTest(['module synth', 'float other 1.3', '; @slider &foo', 'moduleEnd']);
		const sliders: SaveableSlider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				min: 0,
				max: 1,
			},
		];

		const memory = createMemoryViews({ 16: { type: 'float32', value: 0.75 } });
		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([]);
	});
});
