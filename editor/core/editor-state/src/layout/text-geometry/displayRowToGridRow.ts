import type { EditorCodeBlock } from '@8f4e/editor-state-types';

/** Translate a logical display row to its grid row, accounting for every preceding gap. */
export default function displayRowToGridRow(row: number, gaps: EditorCodeBlock['gaps']) {
	let gridRow = row;
	for (const gap of gaps) {
		if (gap.displayRow >= row) break;
		gridRow += gap.heightInRows;
	}
	return gridRow;
}
