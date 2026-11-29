import { createProgram, prepareRenderPass, requireResource, requireUniform } from '@8f4e/web-ui';
import { sCurveWireFragmentShader, sCurveWireVertexShader } from './s-curve-wire-shaders';

const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;
const INSTANCE_FLOATS = 6;
const STRIDE = INSTANCE_FLOATS * FLOAT_BYTES;
const MAX_SEGMENTS = 64;
type WireColor = readonly [number, number, number, number];

interface WireBatch {
	vertexCount: number;
	instances: Float32Array;
	used: number;
}

interface WireRun {
	color: WireColor;
	batches: Array<WireBatch | undefined>;
}

/** Target a half-pixel chord error (at most 3 * dy / (4 * segments^2)) with a bounded segment count. */
function requiredSegments(dx: number, dy: number): number {
	if (dx === 0 || dy === 0) return 1;
	const segments = 2 * Math.max(2, Math.ceil(Math.sqrt(dy * 0.375)));
	return Math.min(segments, MAX_SEGMENTS, Math.max(dx, dy));
}

function sameColor(left: WireColor, right: WireColor): boolean {
	return (
		left === right || (left[0] === right[0] && left[1] === right[1] && left[2] === right[2] && left[3] === right[3])
	);
}

/** Batches pixel endpoints by segment budget. The shader generates the S-curve geometry. */
export function createSCurveWireDrawer(gl: WebGL2RenderingContext) {
	const program = createProgram(gl, sCurveWireVertexShader, sCurveWireFragmentShader, 'S-curve wires');
	let buffer: WebGLBuffer | undefined;
	let vertexArray: WebGLVertexArrayObject | undefined;
	try {
		const instanceBuffer = (buffer = requireResource(gl.createBuffer(), 'S-curve wire instance buffer'));
		const vao = (vertexArray = requireResource(gl.createVertexArray(), 'S-curve wire vertex array'));
		const pixelToClip = requireUniform(gl, program, 'u_pixelToClip');
		const colorUniform = requireUniform(gl, program, 'u_color');
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribDivisor(0, 1);
		gl.enableVertexAttribArray(1);
		gl.vertexAttribDivisor(1, 1);

		const runs: WireRun[] = [];
		let runCount = 0;
		let totalUsed = 0;
		let gpuBytes = 0;
		let destroyed = false;
		return {
			reset(): void {
				for (let i = 0; i < runCount; i++) {
					for (const batch of runs[i].batches) if (batch) batch.used = 0;
				}
				runCount = 0;
				totalUsed = 0;
			},
			drawWire(x1: number, y1: number, x2: number, y2: number, thickness: 1 | 2, color: WireColor): void {
				x1 = Math.round(x1);
				y1 = Math.round(y1);
				x2 = Math.round(x2);
				y2 = Math.round(y2);
				// Canonical endpoints keep the pixel staircase identical when a connection is reversed.
				if (x1 > x2 || (x1 === x2 && y1 > y2)) {
					[x1, x2] = [x2, x1];
					[y1, y2] = [y2, y1];
				}
				const segments = requiredSegments(x2 - x1, Math.abs(y2 - y1));
				// A power-of-two budget bounds unused vertices without requiring a draw per segment count.
				const bucket = 32 - Math.clz32(segments - 1);
				let run = runs[runCount - 1];
				// Equal strokes can be reordered within a run; different colors must keep their compositing order.
				if (!run || !sameColor(run.color, color)) {
					run = runs[runCount] ?? (runs[runCount] = { color, batches: [] });
					run.color = color;
					runCount++;
				}
				const batch = (run.batches[bucket] ??= {
					vertexCount: 6 * (1 << bucket),
					instances: new Float32Array(64 * INSTANCE_FLOATS),
					used: 0,
				});
				if (batch.used === batch.instances.length) {
					const grown = new Float32Array(batch.instances.length * 2);
					grown.set(batch.instances);
					batch.instances = grown;
				}
				const instances = batch.instances;
				let used = batch.used;
				instances[used++] = x1;
				instances[used++] = y1;
				instances[used++] = x2;
				instances[used++] = y2;
				instances[used++] = thickness;
				instances[used++] = segments;
				batch.used = used;
				totalUsed += INSTANCE_FLOATS;
			},
			flush(): void {
				if (totalUsed === 0) return;
				prepareRenderPass(gl, program, vao);
				gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
				const requiredBytes = totalUsed * FLOAT_BYTES;
				if (gpuBytes < requiredBytes) {
					gpuBytes = Math.max(requiredBytes, gpuBytes * 2, 256 * STRIDE);
					gl.bufferData(gl.ARRAY_BUFFER, gpuBytes, gl.DYNAMIC_DRAW);
				}
				// Upload every batch to its own range before drawing, so later batches never overwrite pending draws.
				let offset = 0;
				for (let i = 0; i < runCount; i++) {
					for (const batch of runs[i].batches) {
						if (!batch?.used) continue;
						gl.bufferSubData(gl.ARRAY_BUFFER, offset, batch.instances, 0, batch.used);
						offset += batch.used * FLOAT_BYTES;
					}
				}
				gl.uniform2f(pixelToClip, 2 / gl.drawingBufferWidth, -2 / gl.drawingBufferHeight);
				offset = 0;
				for (let i = 0; i < runCount; i++) {
					const run = runs[i];
					gl.uniform4f(colorUniform, ...run.color);
					for (const batch of run.batches) {
						if (!batch?.used) continue;
						gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STRIDE, offset);
						gl.vertexAttribPointer(1, 2, gl.FLOAT, false, STRIDE, offset + 4 * FLOAT_BYTES);
						gl.drawArraysInstanced(gl.TRIANGLES, 0, batch.vertexCount, batch.used / INSTANCE_FLOATS);
						offset += batch.used * FLOAT_BYTES;
					}
				}
			},
			releaseMemory(): void {
				if (destroyed || gpuBytes === 0) return;
				gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer);
				gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW);
				gpuBytes = 0;
			},
			destroy(): void {
				if (destroyed) return;
				destroyed = true;
				gl.deleteBuffer(instanceBuffer);
				gl.deleteVertexArray(vao);
				gl.deleteProgram(program);
			},
		};
	} catch (error) {
		if (buffer) gl.deleteBuffer(buffer);
		if (vertexArray) gl.deleteVertexArray(vertexArray);
		gl.deleteProgram(program);
		throw error;
	}
}
