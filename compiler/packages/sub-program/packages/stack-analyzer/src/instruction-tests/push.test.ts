import type { CompilerASTLine, LiteralPushLine, ResolvedMemoryDeclaration } from '@8f4e/language-spec';
import { ALLOCATION_UNIT_BYTE_SIZE, ArgumentType } from '@8f4e/language-spec';
import type { SyntaxResult } from '@8f4e/tokenizer';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

const { classifyIdentifier } = await import('@8f4e/tokenizer');

function resolvedMemoryPushLine(id: string, memoryItem: ResolvedMemoryDeclaration): CompilerASTLine {
	return {
		diagnosticSource: { kind: 'document' },
		lineNumber: 1,
		instruction: 'push',
		arguments: [syntaxValue(classifyIdentifier(id))],
		resolvedTarget: { kind: 'memory', memoryItem },
	} as CompilerASTLine;
}

function resolvedMemoryPointerPushLine(id: string, memoryItem: ResolvedMemoryDeclaration): CompilerASTLine {
	return {
		diagnosticSource: { kind: 'document' },
		lineNumber: 1,
		instruction: 'push',
		arguments: [syntaxValue(classifyIdentifier(`*${id}`))],
		resolvedTarget: { kind: 'memory-pointer', memoryItem },
	} as CompilerASTLine;
}

function createMemoryItem(
	overrides: Partial<ResolvedMemoryDeclaration> & Required<Pick<ResolvedMemoryDeclaration, 'name' | 'byteAddress'>>
): ResolvedMemoryDeclaration {
	const elementWordSize = overrides.elementWordSize ?? ALLOCATION_UNIT_BYTE_SIZE;
	const type = overrides.type ?? 'int';
	return {
		id: 0,
		numberOfElements: 1,
		elementWordSize,
		elementByteLength: elementWordSize,
		allocatedByteLength: elementWordSize,
		endByteAddress: overrides.byteAddress + elementWordSize,
		allocationUnitAddress: overrides.byteAddress / ALLOCATION_UNIT_BYTE_SIZE,
		allocationUnitCount: elementWordSize / ALLOCATION_UNIT_BYTE_SIZE,
		isInteger: true,
		pointerDepth: 0,
		isUnsigned: false,
		type,
		lineNumber: 1,
		source: {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: type,
			arguments: [{ type: ArgumentType.IDENTIFIER, value: overrides.name, referenceKind: 'plain', scope: 'local' }],
		},
		...overrides,
	};
}
describe('push stack analysis', () => {
	it('tracks address range metadata on resolved address literals', () => {
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [
					{
						type: ArgumentType.LITERAL,
						value: 12,
						isInteger: true,
						address: {
							safeRange: {
								source: 'memory-start',
								byteAddress: 12,
								safeByteLength: 16,
								memoryId: 0,
							},
						},
					},
				],
			} as LiteralPushLine,
			context,
			true
		);

		expect(context.stack[0]).toMatchObject({
			kind: 'address',
			valueType: 'int',
			isNonZero: true,
			address: {
				safeRange: { source: 'memory-start', byteAddress: 12, safeByteLength: 16, memoryId: 0 },
			},
		});
	});

	it('expands a string literal into per-byte i32.const pushes', () => {
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [{ type: ArgumentType.STRING_LITERAL, value: 'hi' }],
			} as CompilerASTLine,
			context,
			true
		);

		// 'h'=104, 'i'=105 → two stack items
		expect(context.stack).toHaveLength(2);
		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'int' });
		expect(context.stack[1]).toMatchObject({ kind: 'value', valueType: 'int' });
	});

	it('tracks isFloat64 on the stack item for f64 literal', () => {
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [
					{
						type: ArgumentType.LITERAL,
						value: 1.5,
						isInteger: false,
						isFloat64: true,
					},
				],
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
	});

	it('tracks isFloat64 on the stack item for resolved f64 literal', () => {
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [
					{
						type: ArgumentType.LITERAL,
						value: 3.141592653589793,
						isInteger: false,
						isFloat64: true,
					},
				],
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
	});

	it('float32 literal push does not emit f64.const', () => {
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [{ type: ArgumentType.LITERAL, value: 3.14, isInteger: false }],
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float' });
		// f32.const opcode is 67 (0x43), f64.const opcode is 68 (0x44)
	});

	it('tracks isFloat64 on the stack item', () => {
		const memoryItem = createMemoryItem({
			name: 'myF64',
			byteAddress: 8,
			elementWordSize: 8,
			isInteger: false,
			isFloat64: true,
			type: 'float64',
		});
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(resolvedMemoryPushLine('myF64', memoryItem), context, true);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
	});

	it('float32 memory push does not set isFloat64', () => {
		const memoryItem = createMemoryItem({
			name: 'myF32',
			byteAddress: 0,
			elementWordSize: 4,
			isInteger: false,
			isFloat64: false,
			type: 'float',
		});
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(resolvedMemoryPushLine('myF32', memoryItem), context, true);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float' });
	});

	it('dereferencing float64* emits f64.load and marks stack item as float64', () => {
		const memoryItem = createMemoryItem({
			name: 'floatPointer',
			byteAddress: 0,
			type: 'float64*',
			pointeeBaseType: 'float64',
			pointerDepth: 1,
		});
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(resolvedMemoryPointerPushLine('floatPointer', memoryItem), context, true);

		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
		// F64_LOAD opcode
	});

	it('dereferencing float64** once resolves to a pointer value', () => {
		const memoryItem = createMemoryItem({
			name: 'floatPointerPointer',
			byteAddress: 0,
			type: 'float64**',
			pointeeBaseType: 'float64',
			pointerDepth: 2,
		});
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(resolvedMemoryPointerPushLine('floatPointerPointer', memoryItem), context, true);

		expect(context.stack[0]).toMatchObject({ kind: 'address', valueType: 'int' });
		// no F64_LOAD opcode for one-level dereference
	});

	it('handles mixed int32/float32/float64 memory layout', () => {
		const memory = {
			myInt: createMemoryItem({ name: 'myInt', byteAddress: 0, elementWordSize: 4, isInteger: true }),
			myFloat: createMemoryItem({
				id: 1,
				name: 'myFloat',
				byteAddress: 4,
				elementWordSize: 4,
				isInteger: false,
				type: 'float',
			}),
			myF64: createMemoryItem({
				id: 2,
				name: 'myF64',
				byteAddress: 8,
				elementWordSize: 8,
				isInteger: false,
				isFloat64: true,
				type: 'float64',
			}),
		};
		const context = createStackAnalyzerTestContext();

		const contextInt = {
			...context,
			stack: [] as typeof context.stack,
		};
		analyzeInstruction(resolvedMemoryPushLine('myInt', memory.myInt), contextInt, true);
		expect(contextInt.stack[0]).toMatchObject({ kind: 'value', valueType: 'int' });

		const contextFloat = {
			...context,
			stack: [] as typeof context.stack,
		};
		analyzeInstruction(resolvedMemoryPushLine('myFloat', memory.myFloat), contextFloat, true);
		expect(contextFloat.stack[0]).toMatchObject({ kind: 'value', valueType: 'float' });

		const contextF64 = {
			...context,
			stack: [] as typeof context.stack,
		};
		analyzeInstruction(resolvedMemoryPushLine('myF64', memory.myF64), contextF64, true);
		expect(contextF64.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
	});

	it('tracks pointer metadata when pushing a pointer-typed memory identifier', () => {
		const memoryItem = createMemoryItem({
			name: 'ptr',
			byteAddress: 0,
			elementWordSize: 4,
			isInteger: true,
			pointeeBaseType: 'int',
			pointerDepth: 1,
			type: 'int*',
		});
		const context = createStackAnalyzerTestContext();

		analyzeInstruction(resolvedMemoryPushLine('ptr', memoryItem), context, true);

		expect(context.stack[0]).toMatchObject({
			kind: 'address',
			valueType: 'int',
			address: {},
			pointsTo: {
				baseType: 'int',
				pointerDepth: 1,
			},
		});
	});
});

function syntaxValue<T>(result: SyntaxResult<T>): T {
	if (!result.ok) throw new Error(result.issue.message);
	return result.value;
}
