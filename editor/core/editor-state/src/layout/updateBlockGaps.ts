import type { EditorCodeBlock, LayoutGap } from '@8f4e/editor-state-types';
import type { LayoutGapRequest } from './layoutContributionRegistry';

// The index belongs to the exact resolved gap array, so it follows its lifetime automatically.
const gapsByIdentity = new WeakMap<readonly LayoutGap[], Map<number, LayoutGap[]>>();

export function getResolvedGap(
	block: EditorCodeBlock,
	contributionId: number,
	requestIndex: number
): LayoutGap | undefined {
	return gapsByIdentity.get(block.gaps)?.get(contributionId)?.[requestIndex];
}

export default function updateBlockGaps(block: EditorCodeBlock, spaces: readonly LayoutGapRequest[]): void {
	const visible = spaces.flatMap(space => {
		const displayRow = block.displayModel.sourceLineIndexToDisplayRow[space.sourceLineIndex];
		return displayRow === undefined ? [] : [{ ...space, displayRow }];
	});
	visible.sort((left, right) => left.displayRow - right.displayRow || left.order - right.order);
	let precedingRows = 0;
	const byContribution = new Map<number, LayoutGap[]>();
	block.gaps = visible.map(({ order: _order, ...gap }) => {
		const startGridRow = gap.displayRow + 1 + precedingRows;
		precedingRows += gap.heightInRows;
		const resolved = { ...gap, startGridRow };
		let byIndex = byContribution.get(gap.contributionId);
		if (!byIndex) {
			byIndex = [];
			byContribution.set(gap.contributionId, byIndex);
		}
		byIndex[gap.requestIndex] = resolved;
		return resolved;
	});
	gapsByIdentity.set(block.gaps, byContribution);
}
