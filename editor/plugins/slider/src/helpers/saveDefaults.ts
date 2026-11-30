import {
	createNumericMemoryViews,
	getMemoryDefaultEdits,
	type MemoryDefaultEdit,
	type MemoryDefaultValue,
} from '@8f4e/editor-state/memory';
import type { State } from '@8f4e/editor-state-types';
import type { Slider } from '../types';

const valueBuffer = new ArrayBuffer(8);
const valueViews = createNumericMemoryViews(valueBuffer);

function getDecimalPlaces(value: number): number {
	const text = value.toString();
	const exponentMatch = text.match(/e-(\d+)$/i);
	if (exponentMatch) {
		return Number.parseInt(exponentMatch[1], 10);
	}

	return text.includes('.') ? text.split('.')[1].length : 0;
}

function readRuntimeSliderValue(slider: Slider, getWordFromMemory: (allocationUnitAddress: number) => number): number {
	const { byteAddress, valueType } = slider.target;
	const wordSize = Int32Array.BYTES_PER_ELEMENT;
	const wordIndex = Math.floor(byteAddress / wordSize);
	valueViews.int32[0] = getWordFromMemory(wordIndex);
	if (valueType === 'float64') {
		valueViews.int32[1] = getWordFromMemory(wordIndex + 1);
	}
	return valueViews[valueType][(byteAddress % wordSize) / slider.elementByteSize];
}

function formatRuntimeSliderValue(value: number, slider: Slider): string | undefined {
	if (!Number.isFinite(value)) {
		return undefined;
	}

	if (slider.isInteger) {
		return `${Math.round(value)}`;
	}

	const decimalPlaces =
		slider.step !== undefined
			? Math.min(12, getDecimalPlaces(slider.step))
			: slider.target.valueType === 'float64'
				? 12
				: 6;
	const roundedValue = Number.parseFloat(value.toFixed(decimalPlaces));
	const serializedValue = Object.is(roundedValue, -0) ? '0' : roundedValue.toString();

	return /[.eE]/.test(serializedValue) ? serializedValue : `${serializedValue}.0`;
}

function getSliderDefaults(sliders: Slider[], read: (address: number) => number): MemoryDefaultValue[][] {
	return sliders.flatMap(slider => {
		const value = formatRuntimeSliderValue(readRuntimeSliderValue(slider, read), slider);
		return value === undefined
			? []
			: [[{ moduleId: slider.moduleId, memoryName: slider.memoryName, value, isArray: false }]];
	});
}

export function getSliderDefaultEdits(state: State, sliders: Slider[]): MemoryDefaultEdit[] {
	const read = state.callbacks.getWordFromMemory;
	if (!read) return [];
	return getMemoryDefaultEdits(
		state,
		getSliderDefaults(sliders, address => read(address) ?? 0)
	);
}
