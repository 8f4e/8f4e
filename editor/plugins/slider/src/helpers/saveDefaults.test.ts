import { createMemoryViewManager } from '@8f4e/editor-core';
import { prepareDeclarationRead } from '@8f4e/editor-state/memory';
import { createMockCodeBlock, createMockState } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import { describe, expect, it } from 'vitest';
import type { Slider } from '../types';
import { getSliderDefaultEdits } from './saveDefaults';

function createProjectState(blocks: EditorCodeBlock[]): State {
	const state = createMockState();
	state.project.rootLevel.blocks = blocks;
	state.project.activeLevel.blocks = blocks;
	return state;
}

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
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float foo 1.3', 'int bar 1', '; @slider &foo', '; @slider &bar', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 1,
			},
			{
				moduleId: 'synth',
				memoryName: 'bar',
				target: { byteAddress: 20, valueType: 'int32' },
				read: prepareDeclarationRead({ byteAddress: 20, elementWordSize: 4, isInteger: true, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 10,
			},
		];

		const state = createProjectState([codeBlock]);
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
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float gain ; @slider &gain 0 1 0.01', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 32, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 32, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 1,
				step: 0.01,
			},
		];

		const state = createProjectState([codeBlock]);
		const memory = createMemoryViews({ 32: { type: 'float32', value: 1 } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float gain 1.0 ; @slider &gain 0 1 0.01', 'moduleEnd'] },
		]);
	});

	it('rounds float32 values according to the slider step', () => {
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float gain 0.0', '; @slider &gain 0 1 0.01', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'gain',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 1,
				step: 0.01,
			},
		];

		const state = createProjectState([codeBlock]);
		const memory = createMemoryViews({ 16: { type: 'float32', value: 0.699999988079071 } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float gain 0.7', '; @slider &gain 0 1 0.01', 'moduleEnd'] },
		]);
	});

	it('rounds a live float64 value according to the slider step', () => {
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float64 phase 0.0', '; @slider &phase 0 4 0.001', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'phase',
				target: { byteAddress: 16, valueType: 'float64' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 8, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 4,
				step: 0.001,
			},
		];

		const state = createProjectState([codeBlock]);
		const memory = createMemoryViews({ 16: { type: 'float64', value: Math.PI } });

		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([
			{ codeBlock, code: ['module synth', 'float64 phase 3.142', '; @slider &phase 0 4 0.001', 'moduleEnd'] },
		]);
	});

	it('skips sliders when runtime memory cannot be read', () => {
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float foo 1.3', '; @slider &foo', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 1,
			},
		];

		const state = createProjectState([codeBlock]);
		const { memoryViews } = createMemoryViewManager(new ArrayBuffer(0));
		expect(getSliderDefaultEdits(state, sliders, memoryViews)).toEqual([]);
	});

	it('skips sliders without a matching named scalar declaration', () => {
		const codeBlock = createMockCodeBlock({
			blockType: 'module',
			code: ['module synth', 'float other 1.3', '; @slider &foo', 'moduleEnd'],
		});
		const sliders: Slider[] = [
			{
				moduleId: 'synth',
				memoryName: 'foo',
				target: { byteAddress: 16, valueType: 'float32' },
				read: prepareDeclarationRead({ byteAddress: 16, elementWordSize: 4, isInteger: false, isUnsigned: false }),
				x: 0,
				y: 0,
				width: 100,
				height: 20,
				min: 0,
				max: 1,
			},
		];

		const state = createProjectState([codeBlock]);
		const memory = createMemoryViews({ 16: { type: 'float32', value: 0.75 } });
		expect(getSliderDefaultEdits(state, sliders, memory)).toEqual([]);
	});
});
