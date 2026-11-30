import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { getMemoryValueSpec } from '@8f4e/editor-state/memory';
import { describe, expect, it, vi } from 'vitest';
import type { Meter } from '../types';
import drawMeters from './draw';

function createMeterWidget(overrides: Partial<Meter> = {}): Meter {
	return {
		x: 0,
		y: 0,
		width: 20,
		height: 6,
		minValue: 0,
		maxValue: 1,
		isBipolar: false,
		amplitudeLimit: 0,
		inverseValueRange: 1,
		greenEndX: 13,
		yellowEndX: 18,
		overloadMarkerX: 12,
		overloadMarkerWidth: 8,
		read: {
			address: { kind: 'fixed', byteAddress: 0 },
			elementIndex: 0,
			spec: getMemoryValueSpec({ elementWordSize: 4, isInteger: false, isUnsigned: false }),
		},
		...overrides,
	};
}

describe('drawMeters', () => {
	it('renders a segmented horizontal meter based on the current value', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [createMeterWidget({ x: 2, y: 3 })];

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([0.95]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 20, 6);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.positiveBase, 13, 6);
		expect(drawSprite).toHaveBeenCalledWith(13, 0, PALETTE_INDICES.warningBase, 5, 6);
		expect(drawSprite).toHaveBeenCalledWith(18, 0, PALETTE_INDICES.negativeBase, 1, 6);
	});

	it('clamps out-of-range values to a full meter', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [
			createMeterWidget({
				width: 10,
				height: 4,
				greenEndX: 6,
				yellowEndX: 9,
				overloadMarkerX: 2,
			}),
		];

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([2]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.positiveBase, 6, 4);
		expect(drawSprite).toHaveBeenCalledWith(6, 0, PALETTE_INDICES.warningBase, 3, 4);
		expect(drawSprite).toHaveBeenCalledWith(9, 0, PALETTE_INDICES.negativeBase, 1, 4);
	});

	it('returns fully to zero when the bound scalar value is zero', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [
			createMeterWidget({
				width: 12,
				height: 4,
				greenEndX: 8,
				yellowEndX: 10,
				overloadMarkerX: 4,
			}),
		];

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([0]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledTimes(1);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 12, 4);
	});

	it('treats bipolar ranges as amplitude meters so silence renders empty', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [
			createMeterWidget({
				width: 12,
				height: 4,
				minValue: -1,
				maxValue: 1,
				isBipolar: true,
				amplitudeLimit: 1,
				inverseValueRange: 0.5,
				greenEndX: 8,
				yellowEndX: 10,
				overloadMarkerX: 4,
			}),
		];

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([0]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledTimes(1);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 12, 4);
	});

	it('fills negative bipolar values by magnitude', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [
			createMeterWidget({
				minValue: -1,
				maxValue: 1,
				isBipolar: true,
				amplitudeLimit: 1,
				inverseValueRange: 0.5,
			}),
		];

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([-0.5]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.darkSurface, 20, 6);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.positiveBase, 10, 6);
	});

	it('latches a red overload marker at the end of the meter after clipping', () => {
		const engine = createDrawContextMock();
		const values: Meter[] = [
			createMeterWidget({
				width: 12,
				height: 4,
				greenEndX: 8,
				yellowEndX: 10,
				overloadMarkerX: 4,
			}),
		];
		const drawSprite = vi.mocked(engine.drawFill);

		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([1.2]) }));
		expect(drawSprite).toHaveBeenCalledWith(4, 0, PALETTE_INDICES.negativeBase, 8, 4);

		drawSprite.mockClear();
		drawMeters(engine, values, createTestMemoryViews({ float32: new Float32Array([0.4]) }));
		expect(drawSprite).toHaveBeenCalledWith(4, 0, PALETTE_INDICES.negativeBase, 8, 4);
	});
});
