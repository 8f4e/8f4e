import { getVisualLineWidth } from './text-geometry/tabLayout';

/** Measure the source with line numbers and padding, without imposing a minimum width. */
export function getSourceGridWidth(code: readonly string[], tabStopsByLine: readonly (readonly number[])[]): number {
	// Calculate line number column width
	const lineNumberColumnWidth = code.length.toString().length;

	// Prepare code with line numbers (matching project logic)
	const codeWithLineNumbers = code.map((line, index) => {
		const prefix = `${index}`.padStart(lineNumberColumnWidth, '0') + ' ';
		return prefix.length + getVisualLineWidth(line, tabStopsByLine[index] || []);
	});

	return Math.max(...codeWithLineNumbers, 0) + 4;
}
