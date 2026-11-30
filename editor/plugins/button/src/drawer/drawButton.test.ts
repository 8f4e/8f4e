import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock } from '@8f4e/editor-plugin-testing/drawing';
import { prepareDeclarationRead } from '@8f4e/editor-state/memory';
import { createMockState } from '@8f4e/editor-state-testing';
import { textToGlyphIds } from '@8f4e/web-ui';
import { describe, expect, it } from 'vitest';
import type { ButtonWidget } from '../types';
import drawButton from './drawButton';

const control: ButtonWidget = {
	x: 10,
	y: 20,
	width: 32,
	height: 16,
	read: prepareDeclarationRead({ byteAddress: 0, elementWordSize: 4, isInteger: true, isUnsigned: false }),
	target: { byteAddress: 0, valueType: 'int32' },
	offValue: 0,
	onValue: 1,
};

function createTestState() {
	return createMockState({
		viewport: { vGrid: 8, hGrid: 16 },
	});
}

describe('drawButton', () => {
	it('builds the off state from fill rectangles and basic characters', () => {
		const engine = createDrawContextMock();
		const state = createTestState();

		drawButton(engine, state, control, false);

		expect(engine.drawFill.mock.calls).toEqual([
			[10, 20, PALETTE_INDICES.accentSurface, 32, 16],
			[18, 20, PALETTE_INDICES.lightBase, 8, 16],
		]);
		expect(engine.drawGlyphs).toHaveBeenCalledWith(10, 20, textToGlyphIds('[| ]'), PALETTE_INDICES.darkBase);
	});

	it('moves the knob fill and vertical bar to the on position', () => {
		const engine = createDrawContextMock();
		const state = createTestState();

		drawButton(engine, state, control, true);

		expect(engine.drawFill.mock.calls).toEqual([
			[10, 20, PALETTE_INDICES.accentSurface, 32, 16],
			[26, 20, PALETTE_INDICES.lightBase, 8, 16],
		]);
		expect(engine.drawGlyphs).toHaveBeenCalledWith(10, 20, textToGlyphIds('[ |]'), PALETTE_INDICES.darkBase);
	});
});
