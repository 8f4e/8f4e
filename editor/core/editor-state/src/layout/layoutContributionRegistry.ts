import type {
	CodeBlockLayoutContext,
	CodeBlockLayoutContribution,
	EditorCodeBlock,
	EditorLayoutRegistry,
	LayoutGap,
} from '@8f4e/editor-state-types';

export type LayoutGapRequest = Omit<LayoutGap, 'displayRow' | 'startGridRow'> & { order: number };

export interface BlockLayoutRequests {
	verticalSpaceAfterSourceLine: readonly LayoutGapRequest[];
	minGridWidth?: number;
}

export interface LayoutRegistry extends EditorLayoutRegistry {
	getContribution: (codeBlock: EditorCodeBlock) => BlockLayoutRequests;
	publish: (context: CodeBlockLayoutContext) => void;
}

export function createLayoutRegistry(onChange: (codeBlock?: EditorCodeBlock) => void): LayoutRegistry {
	const contributions = new Map<
		number,
		{ order: number; values: WeakMap<EditorCodeBlock, CodeBlockLayoutContribution> }
	>();
	let nextContributionId = 0;
	const listeners = new Set<(context: CodeBlockLayoutContext) => void>();
	return {
		createContribution: ({ order = 0 } = {}) => {
			const contributionId = nextContributionId++;
			const values = new WeakMap<EditorCodeBlock, CodeBlockLayoutContribution>();
			contributions.set(contributionId, { order, values });
			return {
				update: (codeBlock, value) => {
					const previous = values.get(codeBlock);
					if (
						previous?.minGridWidth === value.minGridWidth &&
						(previous?.verticalSpaceAfterSourceLine.length ?? 0) === value.verticalSpaceAfterSourceLine.length &&
						value.verticalSpaceAfterSourceLine.every((space, index) => {
							const old = previous!.verticalSpaceAfterSourceLine[index];
							return old.sourceLineIndex === space.sourceLineIndex && old.heightInRows === space.heightInRows;
						})
					)
						return;
					values.set(codeBlock, {
						minGridWidth: value.minGridWidth,
						verticalSpaceAfterSourceLine: value.verticalSpaceAfterSourceLine.map(space => ({ ...space })),
					});
					onChange(codeBlock);
				},
				getGap: (codeBlock, requestIndex) =>
					codeBlock.gaps.find(gap => gap.contributionId === contributionId && gap.requestIndex === requestIndex),
				remove: codeBlock => {
					if (values.delete(codeBlock)) onChange(codeBlock);
				},
				dispose: () => {
					if (contributions.delete(contributionId)) onChange();
				},
			};
		},
		subscribe: listener => {
			listeners.add(listener);
			onChange();
			return () => {
				listeners.delete(listener);
			};
		},
		getContribution: codeBlock => {
			const verticalSpaceAfterSourceLine: LayoutGapRequest[] = [];
			let minGridWidth: number | undefined;
			for (const [contributionId, { order, values }] of contributions) {
				const value = values.get(codeBlock);
				if (!value) continue;
				value.verticalSpaceAfterSourceLine.forEach((request, requestIndex) => {
					verticalSpaceAfterSourceLine.push({ ...request, contributionId, requestIndex, order });
				});
				if (value.minGridWidth !== undefined) minGridWidth = Math.max(minGridWidth ?? 0, value.minGridWidth);
			}
			return { verticalSpaceAfterSourceLine, minGridWidth };
		},
		publish: context => {
			for (const listener of listeners) listener(context);
		},
	};
}
