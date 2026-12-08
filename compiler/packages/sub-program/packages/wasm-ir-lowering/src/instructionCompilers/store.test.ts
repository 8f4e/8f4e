import { WASM_IF } from '@8f4e/compiler-wasm-utils';
import { wasmLocalGet, wasmLocalSet } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';

import createInstructionCompilerTestContext, {
	compileInstructionForTest,
	createStackFacts,
} from '../../tests/testUtils';
import { i32const } from '../operations';
import store from './store';

describe('store instruction compiler', () => {
	it.each([
		['int8', 1, 58, 0],
		['int8u', 1, 58, 0],
		['int16', 2, 59, 1],
		['int16u', 2, 59, 1],
	] as const)('uses the %s pointee width when proving a store safe', (baseType, width, opcode, alignment) => {
		const context = createInstructionCompilerTestContext();
		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'int' },
					{
						kind: 'address',
						valueType: 'int',
						address: { safeAccessByteWidth: width },
						pointsTo: { baseType, pointerDepth: 1 },
					},
				],
			})
		);

		expect(context.instructions).toEqual([
			...wasmLocalSet(0),
			...wasmLocalSet(1),
			...wasmLocalGet(0),
			...wasmLocalGet(1),
			{ kind: 'memoryAccess', opcode, alignment, offset: 0 },
		]);
	});

	it('stores to a safe memory address', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'int', isNonZero: false },
					{
						kind: 'address',
						valueType: 'int',
						isNonZero: false,
						address: {
							safeRange: {
								source: 'memory-start',
								byteAddress: 0,
								safeByteLength: 4,
								memoryId: 0,
							},
						},
					},
				],
			})
		);

		expect({
			instructions: context.instructions,
		}).toMatchSnapshot();
	});

	it('uses one temporary when the safe address is an adjacent constant', () => {
		const context = createInstructionCompilerTestContext();
		context.instructions.push(...i32const(12));
		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'float64' },
					{ kind: 'address', valueType: 'int', address: { safeAccessByteWidth: 8 } },
				],
			})
		);

		expect(context.instructions).toEqual([
			...wasmLocalSet(0),
			...i32const(12),
			...wasmLocalGet(0),
			{ kind: 'memoryAccess', opcode: 57, alignment: 3, offset: 0 },
		]);
	});

	it('stores to an unsafe memory address with a bounds guard', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 2, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'int', isNonZero: false },
					{ kind: 'value', valueType: 'int', isNonZero: false },
				],
			})
		);

		expect({
			instructions: context.instructions,
		}).toMatchSnapshot();
	});

	it('emits f64.store (opcode 57) for float64 value at safe address', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 3, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'float64', isNonZero: false },
					{
						kind: 'address',
						valueType: 'int',
						isNonZero: false,
						address: {
							safeRange: {
								source: 'memory-start',
								byteAddress: 0,
								safeByteLength: 8,
								memoryId: 0,
							},
						},
					},
				],
			})
		);

		expect(context.instructions).toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 57 })); // F64_STORE opcode
		expect(context.instructions).not.toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 56 })); // no F32_STORE
		expect(context.instructions).not.toContain(54); // no I32_STORE
	});

	it('emits f32.store (opcode 56) for float32 value at safe address, not f64.store', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 4, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'float', isNonZero: false },
					{
						kind: 'address',
						valueType: 'int',
						isNonZero: false,
						address: {
							safeRange: {
								source: 'memory-start',
								byteAddress: 0,
								safeByteLength: 4,
								memoryId: 0,
							},
						},
					},
				],
			})
		);

		expect(context.instructions).toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 56 })); // F32_STORE opcode
		expect(context.instructions).not.toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 57 })); // no F64_STORE
	});

	it('emits f64.store for float64 value at unsafe address', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 5, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'float64', isNonZero: false },
					{ kind: 'value', valueType: 'int', isNonZero: false },
				],
			})
		);

		expect(context.instructions).toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 57 })); // F64_STORE opcode
		expect(context.instructions).not.toContainEqual(expect.objectContaining({ kind: 'memoryAccess', opcode: 56 })); // no F32_STORE
	});

	it('does not guard when an explicit clamp proves the access width is safe', () => {
		const context = createInstructionCompilerTestContext();

		compileInstructionForTest(
			store,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 6, instruction: 'store', arguments: [] },
			context,
			createStackFacts({
				consumedOperands: [
					{ kind: 'value', valueType: 'int', isNonZero: false },
					{ kind: 'address', valueType: 'int', isNonZero: false, address: { safeAccessByteWidth: 4 } },
				],
			})
		);

		expect(context.instructions).not.toContainEqual(expect.objectContaining({ kind: 'block', opcode: WASM_IF }));
	});
});
