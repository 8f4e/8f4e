import { createMockLayoutGap } from '@8f4e/editor-state-testing';
import { describe, expect, it } from 'vitest';
import gridRowToDisplayRow from './gridRowToDisplayRow';

describe('gridRowToDisplayRow', () => {
	it('returns the physical row when no gap applies', () => {
		const gaps = [createMockLayoutGap(5, 3)];
		expect(gridRowToDisplayRow(2, gaps)).toBe(2);
	});

	it('subtracts gap sizes that affect the row', () => {
		const gaps = [createMockLayoutGap(1, 2), createMockLayoutGap(4, 3, { startGridRow: 7, requestIndex: 1 })];
		expect(gridRowToDisplayRow(10, gaps)).toBe(5);
	});

	it('never returns a negative row', () => {
		const gaps = [createMockLayoutGap(0, 10)];
		expect(gridRowToDisplayRow(5, gaps)).toBe(0);
	});

	it('maps rows inside consecutive gaps to the same preceding source row', () => {
		const gaps = [createMockLayoutGap(4, 2), createMockLayoutGap(4, 3, { startGridRow: 7, requestIndex: 1 })];
		expect([4, 5, 6, 7, 8, 9, 10].map(row => gridRowToDisplayRow(row, gaps))).toEqual([4, 4, 4, 4, 4, 4, 5]);
	});
});
