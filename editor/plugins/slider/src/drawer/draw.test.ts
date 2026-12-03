import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { prepareDeclarationRead } from '@8f4e/editor-state/memory';
import { createMockState } from '@8f4e/editor-state-testing';
import { textToGlyphIds } from '@8f4e/web-ui';
import { describe, expect, it, vi } from 'vitest';
import type { Slider } from '../types';
import { drawSliders } from './draw';

const slider: Slider = {
	focusTarget: Symbol('slider'),
	moduleId: 'test',
	x: 10,
	y: 20,
	width: 32,
	height: 32,
	memoryName: 'gain',
	target: { byteAddress: 0, valueType: 'float32' },
	read: prepareDeclarationRead({ byteAddress: 0, elementWordSize: 4, isInteger: false, isUnsigned: false }),
	min: 0,
	max: 1,
};

describe('drawSliders', () => {
	it('draws light shade on each row of the slider handle', () => {
		const engine = createDrawContextMock();
		const state = createMockState({
			viewport: { vGrid: 8, hGrid: 16 },
		});

		drawSliders(engine, state, [slider], createTestMemoryViews({ float32: new Float32Array([0.5]) }));

		const drawSprite = vi.mocked(engine.drawFill);
		const drawGlyphs = vi.mocked(engine.drawGlyphs);
		expect(drawSprite.mock.calls).toEqual([
			[0, 0, PALETTE_INDICES.surfaceRaised2, 32, 32],
			[0, 0, PALETTE_INDICES.accentSurface, 20, 32],
			[12, 0, PALETTE_INDICES.lightBase, 8, 32],
		]);
		expect(drawGlyphs.mock.calls).toEqual([
			[12, 0, textToGlyphIds('░'), PALETTE_INDICES.darkBase],
			[12, 16, textToGlyphIds('░'), PALETTE_INDICES.darkBase],
		]);
	});

	it('marks just the focused slider', () => {
		const engine = createDrawContextMock();
		const state = createMockState({ focusedGap: slider.focusTarget });
		drawSliders(
			engine,
			state,
			[slider, { ...slider, focusTarget: Symbol() }],
			createTestMemoryViews({ float32: new Float32Array([0.5]) })
		);
		const focusMarks = vi.mocked(engine.drawFill).mock.calls.filter(call => call[2] === PALETTE_INDICES.primaryBase);
		expect(focusMarks).toEqual([
			[0, 0, PALETTE_INDICES.primaryBase, 32, 2],
			[0, 30, PALETTE_INDICES.primaryBase, 32, 2],
		]);
	});
});
