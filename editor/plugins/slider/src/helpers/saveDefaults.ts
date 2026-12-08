import {
	getMemoryDefaultEdits,
	type MemoryDefaultEdit,
	type MemoryDefaultValue,
	type NumericMemoryViews,
	readNumericValue,
} from '@8f4e/editor-state/memory';
import type { State } from '@8f4e/editor-state-types';
import type { Slider } from '../types';
import { steppedValue } from './steppedValue';

export type SaveableSlider = Pick<Slider, 'moduleId' | 'memoryName' | 'target' | 'read' | 'min' | 'max' | 'step'>;

function getDecimalPlaces(value: number): number {
	const text = value.toString();
	const exponentMatch = text.match(/e-(\d+)$/i);
	if (exponentMatch) {
		return Number.parseInt(exponentMatch[1], 10);
	}

	return text.includes('.') ? text.split('.')[1].length : 0;
}

/**
 * Rebuilds the configured stop for a runtime value and formats it the way the range
 * declares it, so float32 readback noise (0.100000001) does not reach the source.
 * Returns undefined when the value is not a stop, or when the rebuilt stop does not
 * map back to the readback at the memory's precision: a value the program wrote
 * itself keeps the live-value formatting path.
 */
function getSteppedStop(
	value: number,
	slider: SaveableSlider,
	toMemoryPrecision: (input: number) => number
): number | undefined {
	const step = slider.step;
	if (step === undefined || !(step > 0)) {
		return undefined;
	}

	const candidate = steppedValue(slider.min, slider.max, step, value);
	if (value !== toMemoryPrecision(candidate)) {
		return undefined;
	}

	const decimalPlaces = Math.min(12, Math.max(getDecimalPlaces(step), getDecimalPlaces(slider.min)));
	const stop = Number.parseFloat(candidate.toFixed(decimalPlaces));

	return value === toMemoryPrecision(stop) ? stop : undefined;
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
	const toMemoryPrecision = (input: number): number =>
		slider.target.valueType === 'float32' ? Math.fround(input) : input;
	const endpoint = [slider.min, slider.max].find(bound => value === toMemoryPrecision(bound));
	// Interior stops are rebuilt from the range's origin and step before the live-value
	// fallback, so a float32 readback saves the configured stop and not its noise.
	const stop = getSteppedStop(value, slider, toMemoryPrecision);
	const defaultValue = endpoint ?? stop ?? Number.parseFloat(value.toFixed(decimalPlaces));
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
