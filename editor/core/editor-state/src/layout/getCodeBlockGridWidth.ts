import { CODE_BLOCK_MIN_GRID_WIDTH } from './blockSizeDefaults';
import { getVisualLineWidth } from './text-geometry/tabLayout';

/**
 * Computes the grid width required for a code block.
 * Matches the sizing logic used by project effect.
 *
 * @param code - Code block represented as an array of lines
 * @param tabStopsByLine - Prepared tab stops for each raw source line
 * @param minGridWidth - Minimum grid width (defaults to CODE_BLOCK_MIN_GRID_WIDTH)
 * @returns The grid width in grid units
 */
export default function getCodeBlockGridWidth(
	code: string[],
	tabStopsByLine: number[][],
	minGridWidth = CODE_BLOCK_MIN_GRID_WIDTH
): number {
	return Math.max(minGridWidth, getSourceGridWidth(code, tabStopsByLine));
}

/** Measure the source with line numbers and padding, without imposing a minimum width. */
export function getSourceGridWidth(code: string[], tabStopsByLine: number[][]): number {
	// Calculate line number column width
	const lineNumberColumnWidth = code.length.toString().length;

	// Prepare code with line numbers (matching project logic)
	const codeWithLineNumbers = code.map((line, index) => {
		const prefix = `${index}`.padStart(lineNumberColumnWidth, '0') + ' ';
		return prefix.length + getVisualLineWidth(line, tabStopsByLine[index] || []);
	});

	return Math.max(...codeWithLineNumbers, 0) + 4;
}
