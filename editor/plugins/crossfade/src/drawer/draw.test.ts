import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { describe, expect, it, vi } from 'vitest';
import type { Crossfade } from '../types';
import drawCrossfades from './draw';

function createCrossfadeWidget(overrides: Partial<Crossfade> = {}): Crossfade {
	return {
		x: 0,
		y: 0,
		width: 10,
		height: 8,
		leftWordAddress: 0,
		rightWordAddress: 1,
		handleWidth: 2,
		trackWidth: 8,
		centerX: 4,
		...overrides,
	};
}

describe('drawCrossfades', () => {
	it('draws only the knob when the crossfade is centered', () => {
		const engine = createDrawContextMock();
		const values: Crossfade[] = [createCrossfadeWidget()];

		drawCrossfades(engine, values, createTestMemoryViews({ float32: new Float32Array([0, 0]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.surfaceRaised2, 10, 8);
		expect(drawSprite).toHaveBeenCalledWith(4, 0, PALETTE_INDICES.lightBase, 2, 8);
	});

	it('draws a fill rectangle from the center to the left knob position', () => {
		const engine = createDrawContextMock();
		const values: Crossfade[] = [createCrossfadeWidget()];

		drawCrossfades(engine, values, createTestMemoryViews({ float32: new Float32Array([1, 0]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.surfaceRaised2, 10, 8);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.accentSurface, 6, 8);
		expect(drawSprite).toHaveBeenCalledWith(0, 0, PALETTE_INDICES.lightBase, 2, 8);
	});
});
