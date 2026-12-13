import {
	WASM_BLOCK,
	WASM_END,
	WASM_F32_ADD,
	WASM_F32_CONVERT_I32_S,
	WASM_I32_ADD,
	WASM_TYPE_F32,
	WASM_TYPE_F64,
	WASM_TYPE_I32,
	type WasmTypeValue,
} from '@8f4e/compiler-wasm-utils';
import type { FunctionTypeSignature, WasmIR, WasmIRFunction, WasmIRInstruction } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { emitWasmProgram } from './emitWasmProgram';

it('resolves function and data references in a complete module', async () => {
	const signature = { params: [], results: [WASM_TYPE_I32] } as const satisfies FunctionTypeSignature;
	const ir: WasmIR = {
		functions: new Map<string, WasmIRFunction>([
			[
				'run',
				{
					signature,
					body: {
						locals: [],
						instructions: [
							{ kind: 'i32.const', value: 4 },
							{ kind: 'i32.const', value: 0 },
							{ kind: 'i32.const', value: 2 },
							{ kind: 'memory.init', dataSegmentId: 'defaults' },
							{ kind: 'call', targetFunctionId: 'read' },
						],
					},
				},
			],
			[
				'read',
				{ signature: { params: [], results: [WASM_TYPE_I32] }, import: { moduleName: 'host', fieldName: 'read' } },
			],
		]),
		exports: new Map([['run', 'run']]),
		memory: { moduleName: 'host', fieldName: 'memory', minPages: 1, maxPages: 1 },
		dataSegments: new Map([
			['other', Uint8Array.of(99)],
			['defaults', Uint8Array.of(7, 11)],
		]),
	};
	const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
	const bytes = new Uint8Array(memory.buffer);
	const codeBuffer = emitWasmProgram(ir);
	expect([...codeBuffer.subarray(8, 15)]).toEqual([1, 5, 1, 0x60, 0, 1, WASM_TYPE_I32]);
	const { instance } = await WebAssembly.instantiate(new Uint8Array(codeBuffer), {
		host: { memory, read: () => bytes[4] + bytes[5] },
	});
	expect((instance.exports.run as () => number)()).toBe(18);
});

it('emits function types before multi-result block types and reuses the block type', async () => {
	const sumBlock: WasmIRInstruction[] = [
		{ kind: 'block', opcode: WASM_BLOCK, results: [WASM_TYPE_I32, WASM_TYPE_I32] },
		{ kind: 'i32.const', value: 7 },
		{ kind: 'i32.const', value: 11 },
		WASM_END,
		WASM_I32_ADD,
	];
	const ir: WasmIR = {
		functions: new Map([
			[
				'run',
				{
					signature: { params: [], results: [WASM_TYPE_I32] },
					body: { locals: [], instructions: [...sumBlock, ...sumBlock, WASM_I32_ADD] },
				},
			],
		]),
		exports: new Map([['run', 'run']]),
		memory: { moduleName: 'host', fieldName: 'memory', minPages: 1, maxPages: 1 },
		dataSegments: new Map(),
	};
	const codeBuffer = emitWasmProgram(ir);
	// Section ID, payload length, type count, then the two signatures in registration order.
	expect([...codeBuffer.subarray(8, 20)]).toEqual([1, 10, 2, 0x60, 0, 1, 0x7f, 0x60, 0, 2, 0x7f, 0x7f]);
	const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(codeBuffer), { host: { memory } });
	expect((instance.exports.run as () => number)()).toBe(36);
});

function createSingleFunctionProgram(
	signature: FunctionTypeSignature,
	locals: readonly WasmTypeValue[],
	instructions: readonly WasmIRInstruction[] = []
): WasmIR {
	return {
		functions: new Map([['run', { signature, body: { locals, instructions } }]]),
		exports: new Map([['run', 'run']]),
		memory: { moduleName: 'host', fieldName: 'memory', minPages: 1, maxPages: 1 },
		dataSegments: new Map(),
	};
}

function readUnsignedLEB128(bytes: Uint8Array, offset: number): [value: number, next: number] {
	let value = 0;
	let shift = 0;
	let byte: number;
	do {
		byte = bytes[offset++];
		value |= (byte & 0x7f) << shift;
		shift += 7;
	} while (byte & 0x80);
	return [value, offset];
}

/** Returns the `[count, type]` local declarations of the first function body in the code section. */
function readFirstBodyLocalDeclarations(bytes: Uint8Array): [count: number, type: number][] {
	let offset = 8;
	while (bytes[offset] !== 10) {
		const [size, payload] = readUnsignedLEB128(bytes, offset + 1);
		offset = payload + size;
	}
	[, offset] = readUnsignedLEB128(bytes, offset + 1); // section size
	[, offset] = readUnsignedLEB128(bytes, offset); // body count
	[, offset] = readUnsignedLEB128(bytes, offset); // body size
	let declarationCount: number;
	[declarationCount, offset] = readUnsignedLEB128(bytes, offset);
	const declarations: [number, number][] = [];
	for (let i = 0; i < declarationCount; i++) {
		let count: number;
		[count, offset] = readUnsignedLEB128(bytes, offset);
		declarations.push([count, bytes[offset++]]);
	}
	return declarations;
}

describe('local declarations', () => {
	const noParams = { params: [], results: [] } as const satisfies FunctionTypeSignature;

	it('groups consecutive locals of the same type without merging separate runs', () => {
		const ir = createSingleFunctionProgram(noParams, [WASM_TYPE_I32, WASM_TYPE_I32, WASM_TYPE_F32, WASM_TYPE_I32]);
		const bytes = emitWasmProgram(ir);
		expect(WebAssembly.validate(bytes)).toBe(true);
		expect(readFirstBodyLocalDeclarations(bytes)).toEqual([
			[2, WASM_TYPE_I32],
			[1, WASM_TYPE_F32],
			[1, WASM_TYPE_I32],
		]);
	});

	it('does not count parameters even when their type matches the first local', () => {
		const signature = { params: [WASM_TYPE_I32, WASM_TYPE_I32], results: [] } as const satisfies FunctionTypeSignature;
		const ir = createSingleFunctionProgram(signature, [
			WASM_TYPE_I32,
			WASM_TYPE_I32,
			WASM_TYPE_I32,
			WASM_TYPE_I32,
			WASM_TYPE_F64,
		]);
		const bytes = emitWasmProgram(ir);
		expect(WebAssembly.validate(bytes)).toBe(true);
		expect(readFirstBodyLocalDeclarations(bytes)).toEqual([
			[2, WASM_TYPE_I32],
			[1, WASM_TYPE_F64],
		]);
	});

	it('emits an empty declaration vector when a function only has parameters', () => {
		const signature = { params: [WASM_TYPE_F32], results: [] } as const satisfies FunctionTypeSignature;
		const bytes = emitWasmProgram(createSingleFunctionProgram(signature, [WASM_TYPE_F32]));
		expect(WebAssembly.validate(bytes)).toBe(true);
		expect(readFirstBodyLocalDeclarations(bytes)).toEqual([]);
	});

	it.each([127, 128])('encodes a run of %i locals as one declaration', count => {
		const bytes = emitWasmProgram(createSingleFunctionProgram(noParams, Array(count).fill(WASM_TYPE_I32)));
		expect(WebAssembly.validate(bytes)).toBe(true);
		expect(readFirstBodyLocalDeclarations(bytes)).toEqual([[count, WASM_TYPE_I32]]);
	});

	it('keeps parameter and local indices on both sides of a type change', async () => {
		const signature = {
			params: [WASM_TYPE_I32, WASM_TYPE_F32],
			results: [WASM_TYPE_F32],
		} as const satisfies FunctionTypeSignature;
		const ir = createSingleFunctionProgram(
			signature,
			[WASM_TYPE_I32, WASM_TYPE_F32, WASM_TYPE_I32, WASM_TYPE_I32, WASM_TYPE_F32, WASM_TYPE_I32],
			[
				{ kind: 'local.get', binding: 0 },
				{ kind: 'i32.const', value: 1 },
				WASM_I32_ADD,
				{ kind: 'local.set', binding: 2 },
				{ kind: 'local.get', binding: 1 },
				{ kind: 'local.set', binding: 4 },
				{ kind: 'i32.const', value: 10 },
				{ kind: 'local.set', binding: 5 },
				{ kind: 'local.get', binding: 2 },
				{ kind: 'local.get', binding: 3 },
				WASM_I32_ADD,
				{ kind: 'local.get', binding: 5 },
				WASM_I32_ADD,
				WASM_F32_CONVERT_I32_S,
				{ kind: 'local.get', binding: 4 },
				WASM_F32_ADD,
			]
		);
		const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(emitWasmProgram(ir)), { host: { memory } });
		expect((instance.exports.run as (a: number, b: number) => number)(4, 0.5)).toBe(15.5);
	});
});
