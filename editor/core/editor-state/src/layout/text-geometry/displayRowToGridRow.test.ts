import { createMockLayoutGap } from '@8f4e/editor-state-testing';
import { describe, expect, it } from 'vitest';
import displayRowToGridRow from './displayRowToGridRow';

describe('displayRowToGridRow', () => {
	it('returns the same row when there are no preceding gaps', () => {
		const gaps = [createMockLayoutGap(5, 2)];
		expect(displayRowToGridRow(3, gaps)).toBe(3);
	});

	it('adds the size of each gap that starts before the row', () => {
		const gaps = [
			createMockLayoutGap(1, 2),
			createMockLayoutGap(1, 1, { startGridRow: 4, requestIndex: 1 }),
			createMockLayoutGap(4, 1, { startGridRow: 8, requestIndex: 2 }),
		];
		expect(displayRowToGridRow(1, gaps)).toBe(1);
		expect(displayRowToGridRow(2, gaps)).toBe(5);
		expect(displayRowToGridRow(5, gaps)).toBe(9);
	});
});
