import { PALETTE_INDICES, type PaletteIndex } from '@8f4e/editor-palette';
import type { State } from '@8f4e/editor-state-types';
import type { DrawContext, MemoryViews } from '@8f4e/web-ui';
import { textToGlyphIds } from '@8f4e/web-ui';
import type { ConnectorWidgets } from '../types';

const [LEFT_BRACKET, MARKER, RIGHT_BRACKET, ADDRESS_MARKER, CALL_MARKER] = textToGlyphIds('[*]&>');

const OUTPUT_COLORS = [
	'primaryDark3',
	'primaryDark2',
	'primaryDark1',
	'primaryBase',
	'warningBase',
	'negativeBase',
] as const;

/** Composes a connector from the shared fill and font sprites in background-to-foreground order. */
function drawConnector(
	engine: DrawContext,
	x: number,
	y: number,
	width: number,
	height: number,
	background: PaletteIndex,
	bracketColor: PaletteIndex,
	markerColor?: PaletteIndex,
	markerGlyph = MARKER
): void {
	engine.drawFill(x, y, background, width * 3, height);
	engine.drawSprite(x, y, LEFT_BRACKET, bracketColor, width, height);
	if (markerColor !== undefined) {
		engine.drawSprite(x + width, y, markerGlyph, markerColor, width, height);
	}
	engine.drawSprite(x + width * 2, y, RIGHT_BRACKET, bracketColor, width, height);
}

export default function drawConnectors(
	engine: DrawContext,
	state: State,
	widgets: ConnectorWidgets,
	memoryViews: MemoryViews
): void {
	const { vGrid: width, hGrid: height } = state.viewport;
	const background = PALETTE_INDICES.surfaceOverlay;

	for (const output of widgets.outputs) {
		const { x, y } = output;
		if ('kind' in output) {
			drawConnector(
				engine,
				x,
				y,
				width,
				height,
				background,
				PALETTE_INDICES.secondaryBase,
				PALETTE_INDICES.secondaryBase,
				CALL_MARKER
			);
			continue;
		}
		const { memory } = output;
		if (memory.pointerDepth > 0) {
			const color = PALETTE_INDICES.secondaryBase;
			drawConnector(engine, x, y, width, height, background, color, color, ADDRESS_MARKER);
			continue;
		}

		const rawValue = memory.isInteger
			? memoryViews.int32[memory.allocationUnitAddress]
			: memory.isFloat64
				? memoryViews.float64[memory.byteAddress / 8]
				: memoryViews.float32[memory.allocationUnitAddress];
		const value = Number.isFinite(rawValue) ? rawValue : 0;

		output.calibratedMax = Math.max(1, output.calibratedMax, value);
		output.calibratedMin = Math.min(-1, output.calibratedMin, value);
		const scaleIndex = Math.max(
			0,
			Math.min(
				5,
				Math.round(((value - output.calibratedMin) / (output.calibratedMax + Math.abs(output.calibratedMin))) * 5)
			)
		);

		drawConnector(
			engine,
			x,
			y,
			width,
			height,
			background,
			PALETTE_INDICES.secondaryBase,
			PALETTE_INDICES[OUTPUT_COLORS[scaleIndex] ?? OUTPUT_COLORS[0]]
		);
	}

	for (const { x, y, kind } of widgets.inputs) {
		drawConnector(
			engine,
			x,
			y,
			width,
			height,
			background,
			PALETTE_INDICES.primaryBase,
			kind === 'callable' ? PALETTE_INDICES.primaryBase : undefined,
			CALL_MARKER
		);
	}
}
