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
	// Calculate line number column width
	const lineNumberColumnWidth = code.length.toString().length;
	// Every zero-based row number fits the gutter, so the prefix is a fixed width.
	const prefixWidth = lineNumberColumnWidth + 1;

	// Keep a running maximum over each row's visual width plus the prefix.
	// Avoids building a per-row array and spreading it into Math.max, which
	// throws a RangeError (argument limit) for very tall blocks.
	let longestLine = 0;
	for (let index = 0; index < code.length; index++) {
		const lineWidth = prefixWidth + getVisualLineWidth(code[index], tabStopsByLine[index] || []);
		if (lineWidth > longestLine) {
			longestLine = lineWidth;
		}
	}

	// Calculate width: max(minGridWidth, longestLine + 4 padding)
	return Math.max(minGridWidth, longestLine + 4);
}
