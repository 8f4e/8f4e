import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { textToGlyphIds } from '@8f4e/web-ui';
import { describe, expect, it } from 'vitest';
import { setup } from './__tests__/setup';

describe('keyboard mode hints', () => {
	it.each([
		['view', "You're in view mode, press e to edit"],
		['edit', "You're in edit mode, press ESC to enter view mode"],
	] as const)('draws the %s hint through its canvas overlay', (mode, hint) => {
		const test = setup(mode);
		const draw = createDrawContextMock();
		test.drawCanvasOverlays({
			draw,
			state: test.state,
			viewport: test.state.viewport,
			frameTime: 0,
			prefersReducedMotion: false,
			blockPositions: { ordered: [], byCodeBlock: new Map() },
			memoryViews: createTestMemoryViews(),
		});
		expect(draw.drawGlyphs).toHaveBeenCalledWith(
			test.state.viewport.vGrid,
			0,
			textToGlyphIds(hint),
			PALETTE_INDICES.mutedBase
		);
		expect(draw.drawFill).toHaveBeenCalledWith(
			0,
			0,
			PALETTE_INDICES.surfaceBase,
			(hint.length + 2) * test.state.viewport.vGrid,
			test.state.viewport.hGrid
		);
	});
	it('unregisters its overlay on disposal', () => {
		const test = setup();
		test.disposePlugin();
		const draw = createDrawContextMock();
		test.drawCanvasOverlays({
			draw,
			state: test.state,
			viewport: test.state.viewport,
			frameTime: 0,
			prefersReducedMotion: false,
			blockPositions: { ordered: [], byCodeBlock: new Map() },
			memoryViews: createTestMemoryViews(),
		});
		expect(draw.drawGlyphs).not.toHaveBeenCalled();
	});
});
