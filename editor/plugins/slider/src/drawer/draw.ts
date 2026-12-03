import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { readNumericValue } from '@8f4e/editor-state/memory';
import type { State } from '@8f4e/editor-state-types';
import type { DrawContext, MemoryViews } from '@8f4e/web-ui';
import { textToGlyphIds } from '@8f4e/web-ui';
import type { Slider } from '../types';

const HANDLE_LABEL = textToGlyphIds('░');

export function drawSliders(engine: DrawContext, state: State, sliders: Slider[], memoryViews: MemoryViews): void {
	for (const { x, y, width, height, read, min, max, focusTarget } of sliders) {
		const value = readNumericValue(read, memoryViews);
		if (value === undefined || min === max) {
			continue;
		}

		// Calculate normalized position (0..1)
		const normalizedValue = Math.max(0, Math.min(1, (value - min) / (max - min)));
		const handleWidth = Math.min(state.viewport.vGrid, width);
		const trackWidth = Math.max(width - handleWidth, 1);
		const handleX = Math.floor(normalizedValue * trackWidth);

		engine.startGroup(x, y);

		engine.drawFill(0, 0, PALETTE_INDICES.surfaceRaised2, width, height);
		engine.drawFill(0, 0, PALETTE_INDICES.accentSurface, handleX + handleWidth, height);
		engine.drawFill(handleX, 0, PALETTE_INDICES.lightBase, handleWidth, height);
		engine.drawGlyphs(handleX, 0, HANDLE_LABEL, PALETTE_INDICES.darkBase);
		engine.drawGlyphs(handleX, state.viewport.hGrid, HANDLE_LABEL, PALETTE_INDICES.darkBase);
		if (state.focusedGap === focusTarget) {
			engine.drawFill(0, 0, PALETTE_INDICES.primaryBase, width, 2);
			engine.drawFill(0, height - 2, PALETTE_INDICES.primaryBase, width, 2);
		}

		engine.endGroup();
	}
}
