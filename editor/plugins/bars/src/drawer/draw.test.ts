import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { getMemoryValueSpec } from '@8f4e/editor-state/memory';
import { describe, expect, it, vi } from 'vitest';
import type { Bars } from '../types';
import drawBars from './draw';

function createBarsWidget(overrides: Partial<Bars> = {}): Bars {
	return {
		x: 0,
		y: 0,
		width: 8,
		height: 8,
		minValue: 0,
		inverseValueRange: 1,
		buffer: {
			target: {} as never,
			samples: {
				address: { kind: 'fixed', byteAddress: 0 },
				elementIndex: 0,
				spec: getMemoryValueSpec({ elementWordSize: 4, isInteger: false, isUnsigned: false }),
			},
			elementCount: 4,
		},
		...overrides,
	};
}

describe('drawBars', () => {
	it('renders buffer values as vertical bars', () => {
		const engine = createDrawContextMock();
		const values: Bars[] = [createBarsWidget()];

		drawBars(engine, values, createTestMemoryViews({ float32: new Float32Array([0.25, 0.5, 0.75, 1]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 8, 8);
		expect(drawSprite).toHaveBeenCalledWith(0, 6, PALETTE_INDICES.detailBase, 2, 2);
		expect(drawSprite).toHaveBeenCalledWith(2, 4, PALETTE_INDICES.detailBase, 2, 4);
		expect(drawSprite).toHaveBeenCalledWith(4, 2, PALETTE_INDICES.detailBase, 2, 6);
		expect(drawSprite).toHaveBeenCalledWith(6, 0, PALETTE_INDICES.detailBase, 2, 8);
	});

	it('compresses dense arrays by the maximum value in each column', () => {
		const engine = createDrawContextMock();
		const values: Bars[] = [
			createBarsWidget({
				width: 4,
			}),
		];
		values[0].buffer.elementCount = 8;

		drawBars(
			engine,
			values,
			createTestMemoryViews({ float32: new Float32Array([0, 0.25, 0.1, 0.5, 0.2, 0.75, 0.3, 1]) })
		);

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 6, PALETTE_INDICES.detailBase, 1, 2);
		expect(drawSprite).toHaveBeenCalledWith(1, 4, PALETTE_INDICES.detailBase, 1, 4);
		expect(drawSprite).toHaveBeenCalledWith(2, 2, PALETTE_INDICES.detailBase, 1, 6);
		expect(drawSprite).toHaveBeenCalledWith(3, 0, PALETTE_INDICES.detailBase, 1, 8);
	});
});
