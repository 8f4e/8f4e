import type { ProjectLevel } from '@8f4e/editor-core';

export type AreaRank = (area: number) => number;

/** Capture a frequency-weighted empirical rank, splitting ties at the middle of their range. */
export function createAreaRanking(areas: number[]): AreaRank | undefined {
	if (areas.length === 0) return;
	areas.sort((a, b) => a - b);
	const countBefore = (area: number, includeEqual: boolean) => {
		let left = 0;
		let right = areas.length;
		while (left < right) {
			const middle = (left + right) >>> 1;
			const size = areas[middle];
			if (size < area || (includeEqual && size === area)) left = middle + 1;
			else right = middle;
		}
		return left;
	};
	return area => (countBefore(area, false) + countBefore(area, true)) / (2 * areas.length);
}

/** Creation indices identify an owning group within its level, even across renames and undo/redo. */
export function* walkLevelsByOwner(level: ProjectLevel, key = ''): Generator<[string, ProjectLevel]> {
	yield [key, level];
	for (const block of level.blocks) {
		if (block.childLevel) yield* walkLevelsByOwner(block.childLevel, `${key}/${block.creationIndex}`);
	}
}
