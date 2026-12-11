import { Engine } from 'glugglugglug';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createSlackWireDrawer } from '../src/slack-wire-drawer';

describe('pixelated slack wire shader', () => {
	const size = 64;
	let engine: Engine;
	let drawer: ReturnType<typeof createSlackWireDrawer>;
	beforeAll(() => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		engine = new Engine(canvas);
		drawer = createSlackWireDrawer(engine.gl);
	});
	afterAll(() => {
		drawer.destroy();
		engine.destroy();
	});

	function render(
		x1: number,
		y1: number,
		x2: number,
		y2: number,
		{ slack = 0.25, dashed = false, thickness = 1 }: { slack?: number; dashed?: boolean; thickness?: 1 | 2 } = {}
	) {
		const gl = engine.gl;
		const draw = vi.spyOn(gl, 'drawArraysInstanced');
		try {
			engine.renderFrame(() => {
				drawer.reset();
				drawer.drawWire(x1, y1, x2, y2, thickness, [1, 1, 1, 0.5], dashed);
				drawer.flush(slack);
			});
			// The GPU receives a single instance even when the wire curves.
			expect(draw).toHaveBeenLastCalledWith(gl.TRIANGLES, 0, expect.any(Number), 1);
		} finally {
			draw.mockRestore();
		}
		const pixels = new Uint8Array(size * size * 4);
		gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		expect(gl.getError()).toBe(gl.NO_ERROR);
		return (x: number, y: number) => pixels[((size - 1 - y) * size + x) * 4 + 3];
	}

	test.each([
		[4, 28],
		[28, 4],
	])('draws a continuous translucent sag from x=%i to x=%i without dark joins', (startX, endX) => {
		const alphaAt = render(startX, 8, endX, 8);
		expect(alphaAt(startX, 8)).toBe(128);
		expect(alphaAt(endX, 8)).toBe(128);
		expect(alphaAt(16, 14)).toBe(128);
		expect(alphaAt(16, 8)).toBe(0);
		for (let x = 4; x <= 28; x++) {
			const column = Array.from({ length: size }, (_, y) => alphaAt(x, y)).filter(alpha => alpha !== 0);
			expect(column).toEqual([128]);
		}
	});

	test.each([
		{ slack: 0, midpointY: 8 },
		{ slack: 0.5, midpointY: 20 },
	])('uses the supplied slack ratio $slack without moving the endpoints', ({ slack, midpointY }) => {
		const alphaAt = render(4, 8, 28, 8, { slack });
		expect(alphaAt(4, 8)).toBe(128);
		expect(alphaAt(28, 8)).toBe(128);
		expect(alphaAt(16, midpointY)).toBe(128);
		expect(alphaAt(16, 14)).toBe(0);
	});

	test('keeps vertical wires pixel-aligned after GPU memory release', () => {
		drawer.releaseMemory();
		const alphaAt = render(20, 24, 20, 4);
		for (let y = 4; y <= 24; y++) expect(alphaAt(20, y)).toBe(128);
		expect(alphaAt(21, 12)).toBe(0);
	});

	test('caps the sag of wires whose connectors are far offscreen', () => {
		const alphaAt = render(-40_000, -70, 40_064, -70);
		expect(alphaAt(32, 26)).toBe(128);
		expect(alphaAt(32, 27)).toBe(0);
	});

	test('uses the same six-pixel dashes and four-pixel gaps across the highlighted width', () => {
		const alphaAt = render(4, 8, 28, 8, { slack: 0, dashed: true, thickness: 2 });
		for (let x = 4; x <= 28; x++) {
			const alpha = (x - 4) % 10 < 6 ? 128 : 0;
			expect(alphaAt(x, 7)).toBe(alpha);
			expect(alphaAt(x, 8)).toBe(alpha);
			expect(alphaAt(x, 9)).toBe(0);
		}
	});

	test('continues the pattern around the sag and keeps its phase when reversed or panned', () => {
		const solid = render(4, 8, 28, 8);
		const dashed = render(4, 8, 28, 8, { dashed: true });
		const reversed = render(28, 8, 4, 8, { dashed: true });
		const panned = render(-4, 12, 20, 12, { dashed: true });
		const expectedDashColumns = new Set([4, 5, 6, 7, 8, 13, 14, 15, 16, 17, 18, 22, 23, 24, 25, 26]);
		for (let x = 4; x <= 28; x++) {
			const expected = Array.from({ length: 16 }, (_, y) => (expectedDashColumns.has(x) ? solid(x, y) : 0));
			expect(Array.from({ length: 16 }, (_, y) => dashed(x, y))).toEqual(expected);
			expect(Array.from({ length: 16 }, (_, y) => reversed(x, y))).toEqual(expected);
			if (x >= 8) expect(Array.from({ length: 16 }, (_, y) => panned(x - 8, y + 4))).toEqual(expected);
		}
	});

	test('preserves dash spacing along a nearly vertical wire with distant offscreen endpoints', () => {
		const alphaAt = render(18, -40_000, 20, 40_000, { dashed: true });
		// The rounded sag puts the midpoint at y=1, with half a pixel of dash already drawn there.
		for (let y = 0; y < size; y++) expect(alphaAt(19, y)).toBe((y + 9) % 10 < 6 ? 128 : 0);
	});
});
