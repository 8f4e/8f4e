import { Engine } from 'glugglugglug';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createSCurveWireDrawer } from '../src/s-curve-wire-drawer';

type Point = readonly [number, number];
type WireColor = readonly [number, number, number, number];
type Wire = { from: Point; to: Point; color?: WireColor; dashed?: boolean; animateFlow?: boolean };
const DEFAULT_COLOR: WireColor = [1, 1, 1, 0.5];
const FLOW_COLOR: WireColor = [0, 1, 0, 1];

describe('pixelated S-curve wire shader', () => {
	const size = 64;
	let engine: Engine;
	let drawer: ReturnType<typeof createSCurveWireDrawer>;
	beforeAll(() => {
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		engine = new Engine(canvas);
		drawer = createSCurveWireDrawer(engine.gl);
	});
	afterAll(() => {
		drawer.destroy();
		engine.destroy();
	});

	function renderWires(wires: readonly Wire[], progress = 0) {
		const gl = engine.gl;
		const draw = vi.spyOn(gl, 'drawArraysInstanced');
		const clock = vi.spyOn(performance, 'now').mockReturnValue(progress * 2000);
		const batches: Array<[vertexCount: number, instanceCount: number]> = [];
		try {
			engine.renderFrame(() => {
				drawer.reset();
				for (const { from, to, color = DEFAULT_COLOR, dashed = false, animateFlow = false } of wires) {
					drawer.drawWire(...from, ...to, color, dashed, animateFlow);
				}
				drawer.flush(FLOW_COLOR);
			});
			for (const [mode, first, vertices, instances] of draw.mock.calls) {
				expect(mode).toBe(gl.TRIANGLES);
				expect(first).toBe(0);
				batches.push([vertices, instances]);
			}
			expect(batches.reduce((sum, [, count]) => sum + count, 0)).toBe(wires.length);
		} finally {
			draw.mockRestore();
			clock.mockRestore();
		}
		const pixels = new Uint8Array(size * size * 4);
		gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		expect(gl.getError()).toBe(gl.NO_ERROR);
		return { pixels, batches };
	}

	function render(from: Point, to: Point) {
		return renderWires([{ from, to }]).pixels;
	}

	function alphaAt(pixels: Uint8Array, x: number, y: number): number {
		return pixels[((size - 1 - y) * size + x) * 4 + 3];
	}

	function expectContinuousWire(pixels: Uint8Array, from: Point, to: Point, alphas = [128]) {
		expect(alphas).toContain(alphaAt(pixels, ...from));
		expect(alphas).toContain(alphaAt(pixels, ...to));
		const remaining = new Set<number>();
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const alpha = alphaAt(pixels, x, y);
				if (!alpha) continue;
				expect(alphas).toContain(alpha);
				remaining.add(y * size + x);
			}
		}
		// Every occupied pixel must be reachable from the first connector using an 8-neighbor staircase.
		const queue = [from[1] * size + from[0]];
		remaining.delete(queue[0]);
		while (queue.length) {
			const pixel = queue.pop()!;
			const x = pixel % size;
			const y = Math.floor(pixel / size);
			for (let dy = -1; dy <= 1; dy++) {
				for (let dx = -1; dx <= 1; dx++) {
					if (x + dx < 0 || x + dx >= size) continue;
					const neighbor = (y + dy) * size + x + dx;
					if (remaining.delete(neighbor)) queue.push(neighbor);
				}
			}
		}
		expect(remaining.size).toBe(0);
	}

	test('eases out of and into the connectors with a cubic S shape', () => {
		const pixels = render([8, 12], [56, 44]);
		for (const [x, y] of [
			[8, 12],
			[9, 12],
			[20, 17],
			[32, 28],
			[44, 39],
			[55, 44],
			[56, 44],
		]) {
			expect(alphaAt(pixels, x, y)).toBe(128);
		}
		// The curve sits above the straight diagonal in the first half and below it in the second.
		expect(alphaAt(pixels, 20, 20)).toBe(0);
		expect(alphaAt(pixels, 44, 36)).toBe(0);
	});

	const curvedCases: Array<{ from: Point; to: Point }> = [
		{ from: [8, 12], to: [56, 44] },
		{ from: [8, 48], to: [56, 16] },
		{ from: [16, 4], to: [48, 60] },
		{ from: [16, 60], to: [48, 4] },
		{ from: [24, 4], to: [26, 60] },
		{ from: [24, 60], to: [26, 4] },
		{ from: [10, 10], to: [13, 12] },
		{ from: [10, 12], to: [13, 10] },
	];
	test.each(curvedCases)('draws a reversible continuous curve from $from to $to', ({ from, to }) => {
		const pixels = render(from, to);
		expectContinuousWire(pixels, from, to);
		expect(render(to, from)).toEqual(pixels);
	});

	test('keeps horizontal, vertical and coincident connectors pixel-aligned', () => {
		const horizontal = render([4, 20], [60, 20]);
		drawer.releaseMemory();
		const vertical = render([20, 60], [20, 4]);
		const point = render([32, 32], [32, 32]);
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				expect(alphaAt(horizontal, x, y)).toBe(x >= 4 && x <= 60 && y === 20 ? 128 : 0);
				expect(alphaAt(vertical, x, y)).toBe(x === 20 && y >= 4 && y <= 60 ? 128 : 0);
				expect(alphaAt(point, x, y)).toBe(x === 32 && y === 32 ? 128 : 0);
			}
		}
	});

	test('draws visible parts of long wires with both endpoints offscreen', () => {
		const { pixels, batches } = renderWires([{ from: [-40_000, -20_000], to: [40_064, 20_064] }]);
		expect(batches).toEqual([[384, 1]]);
		expect(alphaAt(pixels, 32, 32)).toBe(128);
		expect(alphaAt(pixels, 32, 34)).toBe(0);
		expect(alphaAt(pixels, 32, 30)).toBe(0);
	});

	test('draws six-pixel dashes and four-pixel gaps on straight wires', () => {
		const { pixels, batches } = renderWires([
			{ from: [4, 8], to: [60, 8] },
			{ from: [4, 20], to: [60, 20], dashed: true },
			{ from: [24, 28], to: [24, 60], dashed: true },
		]);
		expect(batches).toEqual([[6, 3]]);
		for (let step = 0; step <= 56; step++) {
			const alpha = step % 10 < 6 ? 128 : 0;
			expect(alphaAt(pixels, 4 + step, 8)).toBe(128);
			expect(alphaAt(pixels, 4 + step, 20)).toBe(alpha);
			if (step <= 32) expect(alphaAt(pixels, 24, 28 + step)).toBe(alpha);
		}
	});

	test('carries dash phase across curve segments, endpoint reversal and viewport clipping', () => {
		const from: Point = [8, 12];
		const to: Point = [56, 44];
		const curve: Wire = { from, to, dashed: true };
		const { pixels } = renderWires([curve]);
		expect(renderWires([{ ...curve, from: to, to: from }]).pixels).toEqual(pixels);
		// The same gap spans the segment join at (38, 34).
		expect(alphaAt(pixels, 36, 32)).toBe(128);
		expect(alphaAt(pixels, 38, 34)).toBe(0);
		expect(alphaAt(pixels, 39, 35)).toBe(0);
		expect(alphaAt(pixels, 40, 36)).toBe(128);
		expect(alphaAt(render(from, to), 39, 35)).toBe(128);
		// The phase remains anchored to the wire when its first connector moves offscreen.
		const shift = 13;
		const clipped = renderWires([{ ...curve, from: [from[0] - shift, from[1]], to: [to[0] - shift, to[1]] }]);
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size - shift; x++) {
				expect(alphaAt(clipped.pixels, x, y)).toBe(alphaAt(pixels, x + shift, y));
			}
		}
	});

	test.each([
		{ from: [4, 20], to: [60, 20] },
		{ from: [60, 20], to: [4, 20] },
		{ from: [20, 4], to: [20, 60] },
		{ from: [20, 60], to: [20, 4] },
	] as const)('travels from $from to $to once per loop without splitting the pulse', ({ from, to }) => {
		const wire = { from, to, animateFlow: true };
		for (const progress of [0, 0.125, 0.25, 0.5, 0.75, 0.875, 0.9375, 1, 1.125]) {
			const { pixels } = renderWires([wire], progress);
			const head = (progress % 1) * (56 + 10);
			for (let step = 0; step <= 56; step++) {
				const x = from[0] + Math.sign(to[0] - from[0]) * step;
				const y = from[1] + Math.sign(to[1] - from[1]) * step;
				const offset = ((size - 1 - y) * size + x) * 4;
				const highlighted = step >= head - 10 && step < head;
				expect([...pixels.subarray(offset, offset + 4)]).toEqual(highlighted ? [0, 255, 0, 255] : [128, 128, 128, 128]);
			}
		}
	});

	test('carries one opaque pulse per wire regardless of length', () => {
		const long: Wire = { from: [-168, 20], to: [232, 20], animateFlow: true };
		const short: Wire = { from: [4, 8], to: [52, 8], animateFlow: true };
		const { pixels } = renderWires([long, short], 0.5);
		for (let x = 0; x < size; x++) {
			expect(alphaAt(pixels, x, 20)).toBe(x >= 27 && x < 37 ? 255 : 128);
			expect(alphaAt(pixels, x, 8)).toBe(x >= 23 && x < 33 ? 255 : x >= 4 && x <= 52 ? 128 : 0);
		}
		const outside = renderWires([long], 0.25).pixels;
		for (let x = 0; x < size; x++) {
			expect(alphaAt(outside, x, 20)).toBe(128);
		}
	});

	test('keeps the pulse at the same relative progress when the wire stretches', () => {
		const short: Wire = { from: [4, 20], to: [44, 20], animateFlow: true };
		const stretched: Wire = { ...short, to: [56, 20] };
		const first = renderWires([short], 0.75).pixels;
		const second = renderWires([stretched], 0.75).pixels;
		for (let x = 0; x < size; x++) {
			expect(alphaAt(first, x, 20)).toBe(x >= 32 && x < 42 ? 255 : x >= 4 && x <= 44 ? 128 : 0);
			expect(alphaAt(second, x, 20)).toBe(x >= 41 && x < 51 ? 255 : x >= 4 && x <= 56 ? 128 : 0);
		}
	});

	test('keeps animated curve pixels connected and carries the pulse across segments and viewport clipping', () => {
		const wire: Wire = { from: [56, 44], to: [8, 12], animateFlow: true };
		const first = renderWires([wire], 0.25).pixels;
		const second = renderWires([wire], 0.5).pixels;
		expect(first).not.toEqual(second);
		expectContinuousWire(first, wire.from, wire.to, [128, 255]);
		expectContinuousWire(second, wire.from, wire.to, [128, 255]);
		const shift = 13;
		const clipped = renderWires(
			[{ ...wire, from: [wire.from[0] - shift, wire.from[1]], to: [wire.to[0] - shift, wire.to[1]] }],
			0.25
		).pixels;
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size - shift; x++) {
				const index = ((size - 1 - y) * size + x) * 4;
				const sourceIndex = index + shift * 4;
				expect(clipped.subarray(index, index + 4)).toEqual(first.subarray(sourceIndex, sourceIndex + 4));
			}
		}
	});

	test('keeps callable dashes static as the flow phase changes', () => {
		const wire: Wire = { from: [56, 44], to: [8, 12], dashed: true, animateFlow: true };
		expect(renderWires([wire], 0.25).pixels).toEqual(renderWires([wire], 0.5).pixels);
	});

	test('batches straight and short wires by segment budget regardless of stroke style', () => {
		const highlight: WireColor = [0, 1, 0, 1];
		const { pixels, batches } = renderWires([
			{ from: [4, 8], to: [28, 8] },
			{ from: [36, 40], to: [60, 56], color: highlight },
			{ from: [6, 24], to: [6, 40], color: highlight },
			{ from: [36, 4], to: [60, 20] },
		]);
		expect(batches).toEqual([
			[6, 2],
			[48, 2],
		]);
		expect(alphaAt(pixels, 4, 8)).toBe(128);
		const selectedPixel = ((size - 1 - 56) * size + 60) * 4;
		expect([...pixels.subarray(selectedPixel, selectedPixel + 4)]).toEqual([0, 255, 0, 255]);
		expect(alphaAt(pixels, 5, 32)).toBe(0);
		expect(alphaAt(pixels, 6, 32)).toBe(255);
		expect(alphaAt(pixels, 7, 32)).toBe(0);
		const next = renderWires([{ from: [4, 8], to: [28, 8], color: highlight }]);
		expect(next.batches).toEqual([[6, 1]]);
		expect(alphaAt(next.pixels, 60, 56)).toBe(0);
		expect(renderWires([])).toEqual({ pixels: new Uint8Array(size * size * 4), batches: [] });
	});
});
