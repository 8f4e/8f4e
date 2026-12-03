import { expect, it } from 'vitest';
import { steppedValue } from './steppedValue';

it('does not duplicate the endpoint of an exactly stepped decimal range', () => {
	expect(steppedValue(0, 0.9, 0.3, 0.6, 1)).toBe(0.9);
	expect(steppedValue(0, 0.9, 0.3, 0.9, -1)).toBeCloseTo(0.6);
});

it('keeps both endpoints when the step is larger than the range', () => {
	expect(steppedValue(0, 1, 2, 0, 1)).toBe(1);
	expect(steppedValue(0, 1, 2, 1, -1)).toBe(0);
});
