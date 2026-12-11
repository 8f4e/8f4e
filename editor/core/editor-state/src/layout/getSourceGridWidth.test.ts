import { describe, expect, it } from 'vitest';
import { getSourceGridWidth } from './getSourceGridWidth';

describe('getSourceGridWidth', () => {
	it('measures short source without applying a minimum', () => {
		expect(getSourceGridWidth(['x'], [[]])).toBe(7);
	});

	it('includes line numbers and padding in the longest line width', () => {
		const code = ['module test', 'this is a much longer line of code', 'moduleEnd'];
		// Line numbers: "0 ", "1 ", "2 " (2 chars each)
		// Longest line with line number: "1 this is a much longer line of code" = 36 chars
		// Width = 36 + 4 = 40
		expect(
			getSourceGridWidth(
				code,
				code.map(() => [])
			)
		).toBe(40);
	});

	it('accounts for multi-digit line numbers', () => {
		// Create 100 lines to ensure line numbers go to 3 digits
		const code = Array(100)
			.fill(0)
			.map((_, i) => 'line ' + i);
		// Line numbers: "000 ", "001 ", ..., "099 " (4 chars each)
		// Sample line: "099 line 99" = 11 chars
		// Width = 11 + 4 = 15
		expect(
			getSourceGridWidth(
				code,
				code.map(() => [])
			)
		).toBe(15);
	});

	it('handles empty code array', () => {
		expect(getSourceGridWidth([], [])).toBe(4);
	});

	it('measures program source independently of layout width', () => {
		const code = ['module delay', '', 'float[] buffer 44100', 'moduleEnd'];
		// Lines: "0 module delay", "1 ", "2 float[] buffer 44100", "3 moduleEnd"
		// Longest: "2 float[] buffer 44100" = 22 chars
		// Width = 22 + 4 = 26
		expect(
			getSourceGridWidth(
				code,
				code.map(() => [])
			)
		).toBe(26);

		// Test with longer line
		const longCode = ['module test', 'this is a very long line that exceeds the minimum grid width value'];
		expect(
			getSourceGridWidth(
				longCode,
				longCode.map(() => [])
			)
		).toBe(72); // "0 this is a very long line that exceeds the minimum grid width value" = 68 + 4 = 72
	});

	it('uses tab-expanded visual width instead of raw string length', () => {
		const code = ['; @tab 20 24', '\tb'];
		expect(
			getSourceGridWidth(
				code,
				code.map(() => [20, 24])
			)
		).toBe(27);
	});

	it('uses the most recent tab directive for each line', () => {
		const code = ['; @tab 4 8', '\tb', '; @tab 20 24', '\tb'];
		expect(
			getSourceGridWidth(code, [
				[4, 8],
				[4, 8],
				[20, 24],
				[20, 24],
			])
		).toBe(27);
	});

	it('handles very tall blocks without hitting argument limits', () => {
		expect(getSourceGridWidth(Array(200_000).fill('x'), [])).toBe(12);
	});
});
