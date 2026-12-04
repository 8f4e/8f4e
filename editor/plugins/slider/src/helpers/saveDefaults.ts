import {
	getMemoryDefaultEdits,
	type MemoryDefaultEdit,
	type MemoryDefaultValue,
	type NumericMemoryViews,
	readNumericValue,
} from '@8f4e/editor-state/memory';
import type { State } from '@8f4e/editor-state-types';
import type { Slider } from '../types';

export type SaveableSlider = Pick<Slider, 'moduleId' | 'memoryName' | 'target' | 'read' | 'min' | 'max' | 'step'>;

function getDecimalPlaces(value: number): number {
	const text = value.toString();
	const exponentMatch = text.match(/e-(\d+)$/i);
	if (exponentMatch) {
		return Number.parseInt(exponentMatch[1], 10);
	}

	return text.includes('.') ? text.split('.')[1].length : 0;
}

function formatRuntimeSliderValue(value: number | undefined, slider: SaveableSlider): string | undefined {
	if (value === undefined || !Number.isFinite(value)) {
		return undefined;
	}

	if (slider.read.spec.isInteger) {
		return `${Math.round(value)}`;
	}

	const decimalPlaces =
		slider.step !== undefined
			? Math.min(
					12,
					Math.max(getDecimalPlaces(slider.step), getDecimalPlaces(slider.min), getDecimalPlaces(slider.max))
				)
			: slider.target.valueType === 'float64'
				? 12
				: 6;
	// Match endpoints at the memory's precision, but save the configured value rather than the rounded readback.
	const endpoint = [slider.min, slider.max].find(
		bound => value === (slider.target.valueType === 'float32' ? Math.fround(bound) : bound)
	);
	const defaultValue = endpoint ?? Number.parseFloat(value.toFixed(decimalPlaces));
	const serializedValue = Object.is(defaultValue, -0) ? '0' : defaultValue.toString();

	return /[.eE]/.test(serializedValue) ? serializedValue : `${serializedValue}.0`;
}

function getSliderDefaults(sliders: readonly SaveableSlider[], memory: NumericMemoryViews): MemoryDefaultValue[][] {
	return sliders.flatMap(slider => {
		const value = formatRuntimeSliderValue(readNumericValue(slider.read, memory), slider);
		return value === undefined
			? []
			: [[{ moduleId: slider.moduleId, memoryName: slider.memoryName, value, isArray: false }]];
	});
}

export function getSliderDefaultEdits(
	state: State,
	sliders: readonly SaveableSlider[],
	memory: NumericMemoryViews
): MemoryDefaultEdit[] {
	return getMemoryDefaultEdits(state, getSliderDefaults(sliders, memory));
}
