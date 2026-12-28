import { describe, expect, it } from 'vitest';
import { createMockState } from '~/__tests__/helpers/mockEditorState';
import resize from './resize';

describe('resize', () => {
	it('keeps the center when resizing to odd dimensions and back', () => {
		const state = createMockState({
			viewport: {
				x: 5,
				y: 15,
				width: 100,
				height: 60,
				vGrid: 8,
				hGrid: 10,
			},
		});

		resize(state, 123, 95);

		expect(state.viewport).toMatchObject({ width: 123, height: 95, x: -6, y: -2 });
		resize(state, 100, 60);
		expect(state.viewport).toMatchObject({ x: 5, y: 15 });
	});
});
