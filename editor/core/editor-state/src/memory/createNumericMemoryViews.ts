/** Typed storage views over one WebAssembly memory buffer. */
export function createNumericMemoryViews(buffer: ArrayBufferLike) {
	return {
		int8: new Int8Array(buffer),
		uint8: new Uint8Array(buffer),
		int16: new Int16Array(buffer),
		uint16: new Uint16Array(buffer),
		int32: new Int32Array(buffer),
		float32: new Float32Array(buffer),
		float64: new Float64Array(buffer),
	};
}
