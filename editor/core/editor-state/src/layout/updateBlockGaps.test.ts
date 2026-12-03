import { createMockCodeBlock } from '@8f4e/editor-state-testing';
import { describe, expect, it } from 'vitest';
import type { LayoutGapRequest } from './layoutContributionRegistry';
import updateBlockGaps from './updateBlockGaps';

const request = (
	sourceLineIndex: number,
	heightInRows: number,
	overrides: Partial<LayoutGapRequest> = {}
): LayoutGapRequest => ({ sourceLineIndex, heightInRows, contributionId: 0, requestIndex: 0, order: 0, ...overrides });

describe('updateBlockGaps', () => {
	it('inserts contributed gaps using display rows', () => {
		const editorBlock = createMockCodeBlock({
			code: ['module foo', '; layout space', 'push 1', 'moduleEnd'],
			displayModel: {
				lines: [
					{ sourceLineIndex: 0, text: 'module foo' },
					{ sourceLineIndex: 1, text: '; layout space' },
					{ sourceLineIndex: 3, text: 'moduleEnd' },
				],
				sourceLineIndexToDisplayRow: [0, 1, undefined, 2],
			},
		});

		updateBlockGaps(editorBlock, [request(3, 8)]);

		expect(editorBlock.gaps).toEqual([
			{ contributionId: 0, requestIndex: 0, sourceLineIndex: 3, displayRow: 2, startGridRow: 3, heightInRows: 8 },
		]);
	});

	it('retains individual requests in display order, using contribution order and request order for ties', () => {
		const editorBlock = createMockCodeBlock({ code: ['module foo', 'int value', 'moduleEnd'] });

		updateBlockGaps(editorBlock, [
			request(1, 2),
			request(1, 3, { requestIndex: 1 }),
			request(1, 1, { contributionId: 1, order: -1 }),
			request(0, 4, { contributionId: 2 }),
		]);

		expect(
			editorBlock.gaps.map(gap => [gap.contributionId, gap.requestIndex, gap.startGridRow, gap.heightInRows])
		).toEqual([
			[2, 0, 1, 4],
			[1, 0, 6, 1],
			[0, 0, 7, 2],
			[0, 1, 9, 3],
		]);
	});

	it('skips gaps for source lines hidden from the display model', () => {
		const editorBlock = createMockCodeBlock({
			code: ['module foo', '; layout space', 'push 1', 'moduleEnd'],
			displayModel: {
				lines: [
					{ sourceLineIndex: 0, text: 'module foo' },
					{ sourceLineIndex: 3, text: 'moduleEnd' },
				],
				sourceLineIndexToDisplayRow: [0, undefined, undefined, 1],
			},
		});

		updateBlockGaps(editorBlock, [request(1, 8)]);

		expect(editorBlock.gaps.length).toBe(0);
	});
});
