import { Engine } from 'glugglugglug';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createSCurveWireDrawer } from '../src/s-curve-wire-drawer';

type Point = readonly [number, number];
type WireColor = readonly [number, number, number, number];
type Wire = { from: Point; to: Point; thickness: 1 | 2; color?: WireColor };
const DEFAULT_COLOR: WireColor = [1, 1, 1, 0.5];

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

	function renderWires(wires: readonly Wire[]) {
		const gl = engine.gl;
		const draw = vi.spyOn(gl, 'drawArraysInstanced');
		const batches: Array<[vertexCount: number, instanceCount: number]> = [];
		try {
			engine.renderFrame(() => {
				drawer.reset();
				for (const { from, to, thickness, color = DEFAULT_COLOR } of wires) {
					drawer.drawWire(...from, ...to, thickness, color);
				}
				drawer.flush();
			});
			for (const [mode, first, vertices, instances] of draw.mock.calls) {
				expect(mode).toBe(gl.TRIANGLES);
				expect(first).toBe(0);
				batches.push([vertices, instances]);
			}
			expect(batches.reduce((sum, [, count]) => sum + count, 0)).toBe(wires.length);
		} finally {
			draw.mockRestore();
		}
		const pixels = new Uint8Array(size * size * 4);
		gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		expect(gl.getError()).toBe(gl.NO_ERROR);
		return { pixels, batches };
	}

	function render(from: Point, to: Point, thickness: 1 | 2 = 1) {
		return renderWires([{ from, to, thickness }]).pixels;
	}

	function alphaAt(pixels: Uint8Array, x: number, y: number): number {
		return pixels[((size - 1 - y) * size + x) * 4 + 3];
	}

	function expectContinuousWire(pixels: Uint8Array, from: Point, to: Point) {
		expect(alphaAt(pixels, ...from)).toBe(128);
		expect(alphaAt(pixels, ...to)).toBe(128);
		const remaining = new Set<number>();
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				const alpha = alphaAt(pixels, x, y);
				if (!alpha) continue;
				expect(alpha).toBe(128);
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
		for (const thickness of [1, 2] as const) {
			const pixels = render(from, to, thickness);
			expectContinuousWire(pixels, from, to);
			expect(render(to, from, thickness)).toEqual(pixels);
		}
	});

	test('keeps horizontal, vertical and coincident connectors pixel-aligned', () => {
		const horizontal = render([4, 20], [60, 20], 2);
		drawer.releaseMemory();
		const vertical = render([20, 60], [20, 4]);
		const point = render([32, 32], [32, 32]);
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				expect(alphaAt(horizontal, x, y)).toBe(x >= 4 && x <= 60 && (y === 19 || y === 20) ? 128 : 0);
				expect(alphaAt(vertical, x, y)).toBe(x === 20 && y >= 4 && y <= 60 ? 128 : 0);
				expect(alphaAt(point, x, y)).toBe(x === 32 && y === 32 ? 128 : 0);
			}
		}
	});

	test('draws visible parts of long wires with both endpoints offscreen', () => {
		const { pixels, batches } = renderWires([{ from: [-40_000, -20_000], to: [40_064, 20_064], thickness: 1 }]);
		expect(batches).toEqual([[384, 1]]);
		expect(alphaAt(pixels, 32, 32)).toBe(128);
		expect(alphaAt(pixels, 32, 34)).toBe(0);
		expect(alphaAt(pixels, 32, 30)).toBe(0);
	});

	test('batches straight and short wires separately and skips an empty frame', () => {
		const { pixels, batches } = renderWires([
			{ from: [4, 8], to: [28, 8], thickness: 1 },
			{ from: [36, 40], to: [60, 56], thickness: 2 },
			{ from: [6, 24], to: [6, 40], thickness: 1 },
			{ from: [36, 4], to: [60, 20], thickness: 1 },
		]);
		expect(batches).toEqual([
			[6, 2],
			[48, 2],
		]);
		expect(alphaAt(pixels, 4, 8)).toBe(128);
		expect(alphaAt(pixels, 60, 56)).toBe(128);
		expect(renderWires([])).toEqual({ pixels: new Uint8Array(size * size * 4), batches: [] });
	});

	test('preserves the compositing order of overlapping different-colored wires', () => {
		const normal: WireColor = [1, 0, 0, 0.5];
		const highlight: WireColor = [0, 1, 0, 1];
		const { pixels, batches } = renderWires([
			{ from: [4, 32], to: [60, 32], thickness: 1, color: normal },
			{ from: [32, 4], to: [32, 60], thickness: 1, color: highlight },
			{ from: [8, 8], to: [56, 56], thickness: 1, color: normal },
		]);
		expect(batches).toEqual([
			[6, 1],
			[6, 1],
			[96, 1],
		]);
		const center = ((size - 1 - 32) * size + 32) * 4;
		const [red, green, blue, alpha] = pixels.subarray(center, center + 4);
		// The opaque highlight covers the first wire, then the last translucent wire blends over it.
		expect(red).toBe(128);
		expect(green).toBeGreaterThanOrEqual(127);
		expect(green).toBeLessThanOrEqual(128);
		expect(blue).toBe(0);
		expect(alpha).toBe(255);
		const next = renderWires([{ from: [4, 8], to: [28, 8], thickness: 1, color: highlight }]);
		expect(next.batches).toEqual([[6, 1]]);
		expect(alphaAt(next.pixels, 32, 32)).toBe(0);
	});
});
