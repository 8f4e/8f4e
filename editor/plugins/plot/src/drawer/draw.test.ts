import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { getMemoryValueSpec, type PreparedBuffer } from '@8f4e/editor-state/memory';
import { describe, expect, it, vi } from 'vitest';
import type { Plot } from '../types';
import drawPlotters from './draw';

function createBuffer(elementCount: number): PreparedBuffer {
	return {
		target: {} as never,
		samples: {
			address: { kind: 'fixed', byteAddress: 0 },
			elementIndex: 0,
			spec: getMemoryValueSpec({ elementWordSize: 1, isInteger: true, isUnsigned: false }),
		},
		elementCount,
	};
}

describe('drawPlotters', () => {
	it('renders one sample per point for short arrays', () => {
		const engine = createDrawContextMock();
		const values: Plot[] = [
			{
				x: 0,
				y: 0,
				width: 12,
				height: 32,
				buffer: createBuffer(4),
				minValue: 0,
				maxValue: 3,
			},
		];

		drawPlotters(engine, values, createTestMemoryViews({ int8: new Int8Array([0, 1, 2, 3]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 12, 32);
		expect(drawSprite).toHaveBeenCalledWith(0, 31, PALETTE_INDICES.onDarkAccent, 3, 1);
		expect(drawSprite).toHaveBeenCalledWith(3, 21, PALETTE_INDICES.onDarkAccent, 3, 1);
		expect(drawSprite).toHaveBeenCalledWith(6, 10, PALETTE_INDICES.onDarkAccent, 3, 1);
		expect(drawSprite).toHaveBeenCalledWith(9, 0, PALETTE_INDICES.onDarkAccent, 3, 1);
	});

	it('matches sparse background width to the rendered trace width', () => {
		const engine = createDrawContextMock();
		const values: Plot[] = [
			{
				x: 0,
				y: 0,
				width: 13,
				height: 32,
				buffer: createBuffer(4),
				minValue: 0,
				maxValue: 3,
			},
		];

		drawPlotters(engine, values, createTestMemoryViews({ int8: new Int8Array([0, 1, 2, 3]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 12, 32);
		expect(drawSprite).toHaveBeenCalledWith(9, 0, PALETTE_INDICES.onDarkAccent, 3, 1);
	});

	it('renders dense arrays as per-column min/max envelopes instead of truncating', () => {
		const engine = createDrawContextMock();
		const values: Plot[] = [
			{
				x: 0,
				y: 0,
				width: 12,
				height: 32,
				buffer: createBuffer(24),
				minValue: 0,
				maxValue: 10,
			},
		];

		const samples = Array.from({ length: 24 }, (_, index) => (index % 2 === 0 ? 0 : 10));
		drawPlotters(engine, values, createTestMemoryViews({ int8: new Int8Array(samples) }));

		const drawSprite = vi.mocked(engine.drawFill);
		const traceCalls = drawSprite.mock.calls.filter((call: unknown[]) => call[2] === PALETTE_INDICES.onDarkAccent);

		expect(traceCalls).toHaveLength(12);
		expect(traceCalls[0]).toEqual([0, 0, PALETTE_INDICES.onDarkAccent, 1, 32]);
		expect(traceCalls[11]).toEqual([11, 0, PALETTE_INDICES.onDarkAccent, 1, 32]);
	});
});
