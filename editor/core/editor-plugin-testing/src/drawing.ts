import { DrawContext, type MemoryViews } from '@8f4e/web-ui';
import { type Mock, vi } from 'vitest';

/** Creates fresh empty memory views for drawer unit tests, with explicitly supplied samples if needed. */
export function createTestMemoryViews(overrides: Partial<MemoryViews> = {}): MemoryViews {
	const buffer = new ArrayBuffer(0);
	return {
		int8: new Int8Array(buffer),
		int16: new Int16Array(buffer),
		int32: new Int32Array(buffer),
		uint8: new Uint8Array(buffer),
		uint16: new Uint16Array(buffer),
		float32: new Float32Array(buffer),
		float64: new Float64Array(buffer),
		...overrides,
	};
}

type RecordedDrawMethod =
	| 'startGroup'
	| 'endGroup'
	| 'drawSprite'
	| 'drawFill'
	| 'drawGlyphs'
	| 'drawNumericText'
	| 'drawResolvedText';

export type DrawContextMock = DrawContext & { [Method in RecordedDrawMethod]: Mock<DrawContext[Method]> } & {
	clear(): void;
};

/** Records draw calls with Vitest spies without drawing pixels or rewriting coordinates. */
export function createDrawContextMock(): DrawContextMock {
	const calls = {
		startGroup: vi.fn<DrawContext['startGroup']>(),
		endGroup: vi.fn<DrawContext['endGroup']>(),
		drawSprite: vi.fn<DrawContext['drawSprite']>(),
		drawFill: vi.fn<DrawContext['drawFill']>(),
		drawGlyphs: vi.fn<DrawContext['drawGlyphs']>(),
		drawNumericText: vi.fn<DrawContext['drawNumericText']>(),
		drawResolvedText: vi.fn<DrawContext['drawResolvedText']>(),
	};
	// Drawing is intercepted by the spies, so no character width is needed.
	return Object.assign(new DrawContext({ drawSprite: calls.drawSprite }, 0), calls, {
		clear() {
			for (const call of Object.values(calls)) call.mockClear();
		},
	});
}
