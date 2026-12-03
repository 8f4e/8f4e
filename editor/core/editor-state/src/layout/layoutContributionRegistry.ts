import type {
	CodeBlockLayoutContext,
	CodeBlockLayoutContribution,
	CodeBlockLayoutSubscription,
	EditorCodeBlock,
	EditorLayoutRegistry,
	GapRequest,
} from '@8f4e/editor-state-types';

export interface LayoutGapRequest extends Readonly<GapRequest> {
	readonly contributionId: number;
	readonly requestIndex: number;
	order: number;
}

export interface BlockLayoutRequests {
	gaps: readonly LayoutGapRequest[];
	minGridWidth?: number;
}

export interface LayoutRegistry extends EditorLayoutRegistry {
	getContribution: (codeBlock: EditorCodeBlock) => BlockLayoutRequests;
	publishRequests: (context: CodeBlockLayoutContext) => void;
	publishSettled: (context: CodeBlockLayoutContext) => void;
}

export function createLayoutRegistry(onChange: (codeBlock?: EditorCodeBlock) => void): LayoutRegistry {
	const contributions = new Map<
		number,
		{ order: number; values: WeakMap<EditorCodeBlock, CodeBlockLayoutContribution> }
	>();
	let nextContributionId = 0;
	const subscriptions = new Set<CodeBlockLayoutSubscription>();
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
						(previous?.gaps.length ?? 0) === value.gaps.length &&
						value.gaps.every((space, index) => {
							const old = previous!.gaps[index];
							return (
								old.sourceLineIndex === space.sourceLineIndex &&
								old.heightInRows === space.heightInRows &&
								old.focusTarget === space.focusTarget
							);
						})
					)
						return false;
					values.set(codeBlock, {
						minGridWidth: value.minGridWidth,
						gaps: value.gaps.map(space => ({ ...space })),
					});
					onChange(codeBlock);
					return true;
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
		subscribe: subscription => {
			subscriptions.add(subscription);
			onChange();
			return () => {
				subscriptions.delete(subscription);
			};
		},
		getContribution: codeBlock => {
			const gaps: LayoutGapRequest[] = [];
			let minGridWidth: number | undefined;
			for (const [contributionId, { order, values }] of contributions) {
				const value = values.get(codeBlock);
				if (!value) continue;
				value.gaps.forEach((request, requestIndex) => {
					gaps.push({ ...request, contributionId, requestIndex, order });
				});
				if (value.minGridWidth !== undefined) minGridWidth = Math.max(minGridWidth ?? 0, value.minGridWidth);
			}
			return { gaps, minGridWidth };
		},
		publishRequests: context => {
			for (const subscription of subscriptions) subscription.request?.(context);
		},
		publishSettled: context => {
			for (const subscription of subscriptions) subscription.settled?.(context);
		},
	};
}
