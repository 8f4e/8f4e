import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { readNumericValue } from '@8f4e/editor-state/memory';
import type { State } from '@8f4e/editor-state-types';
import type { DrawContext, MemoryViews } from '@8f4e/web-ui';
import { textToGlyphIds } from '@8f4e/web-ui';
import type { ButtonWidget } from '../types';
import drawButton from './drawButton';

const INVALID_LABEL = textToGlyphIds('[__]');

export function drawButtons(draw: DrawContext, state: State, buttons: ButtonWidget[], memory: MemoryViews): void {
	for (const button of buttons) {
		const value = readNumericValue(button.read, memory);
		const isFloat32 = button.target.valueType === 'float32';
		const onValue = isFloat32 ? Math.fround(button.onValue) : button.onValue;
		const offValue = isFloat32 ? Math.fround(button.offValue) : button.offValue;
		if (value === onValue || value === offValue) {
			drawButton(draw, state, button, value === onValue);
		} else {
			draw.drawGlyphs(button.x, button.y, INVALID_LABEL, PALETTE_INDICES.secondaryBase);
		}
	}
}
