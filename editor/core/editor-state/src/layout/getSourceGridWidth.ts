import { getVisualLineWidth } from './text-geometry/tabLayout';

/** Measure the source with line numbers and padding, without imposing a minimum width. */
export function getSourceGridWidth(code: readonly string[], tabStopsByLine: readonly (readonly number[])[]): number {
	const prefixWidth = code.length.toString().length + 1;
	let maxWidth = 0;

	for (let index = 0; index < code.length; index++) {
		const rowWidth = prefixWidth + getVisualLineWidth(code[index], tabStopsByLine[index] || []);
		if (rowWidth > maxWidth) {
			maxWidth = rowWidth;
		}
	}

	return maxWidth + 4;
}
