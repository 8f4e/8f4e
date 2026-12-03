import type { EditorCodeBlock } from '@8f4e/editor-state-types';

/** Translate a grid row to its logical display row. Rows inside a gap resolve to its preceding source row. */
export default function gridRowToDisplayRow(physicalRow: number, gaps: EditorCodeBlock['gaps']) {
	let offset = 0;
	for (const gap of gaps) {
		if (physicalRow < gap.startGridRow) break;
		if (physicalRow < gap.startGridRow + gap.heightInRows) return gap.displayRow;
		offset += gap.heightInRows;
	}

	return Math.max(physicalRow - offset, 0);
}
