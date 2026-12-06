import { WASM_BLOCK, WASM_END, WASM_I32_ADD, WASM_TYPE_I32 } from '@8f4e/compiler-wasm-utils';
import type { FunctionTypeSignature, WasmIR, WasmIRFunction, WasmIRInstruction } from '@8f4e/language-spec';
import { expect, it } from 'vitest';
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
