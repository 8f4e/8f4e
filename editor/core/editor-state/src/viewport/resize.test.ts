import { describe, expect, it } from 'vitest';
import { createMockState } from '~/__tests__/helpers/mockEditorState';
import { createMockEventDispatcherWithVitest } from '~/__tests__/helpers/mockEventDispatcher';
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

		const events = createMockEventDispatcherWithVitest();
		resize(state, 123, 95, events);

		expect(state.viewport).toMatchObject({ width: 123, height: 95, x: -6, y: -2 });
		expect(events.dispatch).toHaveBeenCalledExactlyOnceWith('viewportChanged', {
			previousX: 5,
			previousY: 15,
			x: -6,
			y: -2,
		});
		resize(state, 100, 60, events);
		expect(state.viewport).toMatchObject({ x: 5, y: 15 });
	});

	it('skips viewportChanged when the rounded origin stays fixed', () => {
		const state = createMockState({ viewport: { width: 100, height: 60, x: 5 } });
		const events = createMockEventDispatcherWithVitest();

		resize(state, 101, 60, events);

		expect(state.viewport).toMatchObject({ width: 101, x: 5, y: 0 });
		expect(events.dispatch).not.toHaveBeenCalled();
	});
});
