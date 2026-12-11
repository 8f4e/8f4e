import type {
	CompilationContext,
	CompilerASTLine,
	FunctionMetadata,
	LiteralPushLine,
	PlannedMemoryDeclaration,
	PlannedMemoryModule,
} from '@8f4e/language-spec';
import { ArgumentType, createFunctionId, ErrorCode } from '@8f4e/language-spec';
import type { SyntaxResult } from '@8f4e/tokenizer';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

const { classifyIdentifier } = await import('@8f4e/tokenizer');

function registerFunction(context: CompilationContext, ...targetFunctions: FunctionMetadata[]): void {
	context.namespace.functions = {
		byId: Object.fromEntries(
			targetFunctions.map(targetFunction => [
				createFunctionId(
					targetFunction.name,
					targetFunction.signature.parameters.map(parameter => parameter.type)
				),
				targetFunction,
			])
		),
		arityByName: Object.fromEntries(
			targetFunctions.map(targetFunction => [targetFunction.name, targetFunction.signature.parameters.length])
		),
	};
}

describe('call stack analysis', () => {
	it.each(['int', 'float'] as const)('checks a fixed target before global overloads for %s arguments', type => {
		const context = createStackAnalyzerTestContext();
		const fixedTarget = {
			id: 'increment__int',
			name: 'increment',
			signature: { parameters: [{ name: 'value', type: 'int' }], returns: ['int'] },
		} satisfies FunctionMetadata;
		const globalOverload = {
			id: 'apply__float',
			name: 'apply',
			signature: { parameters: [{ name: 'value', type: 'float' }], returns: ['float'] },
		} satisfies FunctionMetadata;
		registerFunction(context, fixedTarget, globalOverload);
		context.stack.push({ kind: 'value', valueType: type, isNonZero: false });
		const line = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'call',
			arguments: [syntaxValue(classifyIdentifier('apply'))],
			callTarget: { kind: 'fixed', function: fixedTarget },
		} as const;
		if (type === 'int') {
			expect(analyzeInstruction(line, context, true).targetFunctionId).toBe(fixedTarget.id);
			expect(context.stack).toMatchObject([{ valueType: 'int' }]);
		} else {
			expect(() => analyzeInstruction(line, context, true)).toThrow(`${ErrorCode.FUNCTION_OVERLOAD_NO_MATCH}`);
		}
	});

	it('tracks float64 parameter and return types on stack', () => {
		const context = createStackAnalyzerTestContext();
		const targetFunction = {
			id: createFunctionId('foo64', ['float64']),
			name: 'foo64',
			signature: { parameters: [{ name: 'value', type: 'float64' }], returns: ['float64'] },
		} satisfies FunctionMetadata;
		registerFunction(context, targetFunction);
		context.stack.push({ kind: 'value', valueType: 'float64', isNonZero: false });

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'call',
				arguments: [syntaxValue(classifyIdentifier('foo64'))],
				callTarget: { kind: 'overload', arity: 1 },
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack).toHaveLength(1);
		expect(context.stack[0]).toMatchObject({ kind: 'value', valueType: 'float64' });
	});

	it('resolves scalar overloads from stack operand types', () => {
		const context = createStackAnalyzerTestContext();
		const intOverload = {
			id: 'convert__int',
			name: 'convert',
			signature: { parameters: [{ name: 'value', type: 'int' }], returns: [] },
		} satisfies FunctionMetadata;
		const floatOverload = {
			id: 'convert__float',
			name: 'convert',
			signature: { parameters: [{ name: 'value', type: 'float' }], returns: [] },
		} satisfies FunctionMetadata;
		registerFunction(context, intOverload, floatOverload);
		context.stack.push({ kind: 'value', valueType: 'float', isNonZero: false });

		const facts = analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'call',
				arguments: [syntaxValue(classifyIdentifier('convert'))],
				callTarget: { kind: 'overload', arity: 1 },
			},
			context,
			true
		);

		expect(facts.targetFunctionId).toBe(floatOverload.id);
		expect('used' in floatOverload).toBe(false);
		expect('used' in intOverload).toBe(false);

		expect(context.stack).toEqual([]);
	});

	it('resolves pointer overloads from pointee metadata', () => {
		const context = createStackAnalyzerTestContext();
		const intOverload = {
			id: 'wrap__int',
			name: 'wrap',
			signature: { parameters: [{ name: 'value', type: 'int' }], returns: [] },
		} satisfies FunctionMetadata;
		const pointerOverload = {
			id: 'wrap__float_p',
			name: 'wrap',
			signature: { parameters: [{ name: 'value', type: 'float*' }], returns: [] },
		} satisfies FunctionMetadata;
		registerFunction(context, intOverload, pointerOverload);
		context.stack.push({
			kind: 'address',
			valueType: 'int',
			address: {},
			pointsTo: { baseType: 'float', pointerDepth: 1 },
		});

		const facts = analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'call',
				arguments: [syntaxValue(classifyIdentifier('wrap'))],
				callTarget: { kind: 'overload', arity: 1 },
			},
			context,
			true
		);

		expect(facts.targetFunctionId).toBe(pointerOverload.id);

		expect(context.stack).toEqual([]);
	});

	it('resolves pointer overloads from known memory address literals', () => {
		const previousTrigger: PlannedMemoryDeclaration = {
			id: 0,
			name: 'previousTrigger',
			elementByteLength: 4,
			allocatedByteLength: 4,
			endByteAddress: 4,
			numberOfElements: 1,
			elementWordSize: 4,
			allocationUnitAddress: 0,
			allocationUnitCount: 1,
			byteAddress: 0,
			isInteger: true,
			pointerDepth: 0,
			isUnsigned: false,
			type: 'int',
			lineNumber: 1,
			source: {
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'int',
				arguments: [
					{ type: ArgumentType.IDENTIFIER, value: 'previousTrigger', referenceKind: 'plain', scope: 'local' },
				],
			},
		};
		const plannedModule: PlannedMemoryModule = {
			id: 'test',
			lineNumber: 0,
			byteAddress: 0,
			allocationUnitCount: 1,
			allocatedByteLength: 4,
			endByteAddress: 4,
			memory: { previousTrigger },
			declarations: [previousTrigger],
		};
		const context = createStackAnalyzerTestContext({
			currentPlannedModule: plannedModule,
			memoryPlan: {
				modules: { test: plannedModule },
				moduleList: [plannedModule],
			},
		});
		const targetFunction = {
			id: 'risingEdge__int__int_p',
			name: 'risingEdge',
			signature: {
				parameters: [
					{ name: 'arg1', type: 'int' },
					{ name: 'arg2', type: 'int*' },
				],
				returns: [],
			},
		} satisfies FunctionMetadata;
		registerFunction(context, targetFunction);

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'push',
				arguments: [{ type: ArgumentType.LITERAL, value: 1, isInteger: true }],
			},
			context,
			true
		);
		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 2,
				instruction: 'push',
				arguments: [
					{
						type: ArgumentType.LITERAL,
						value: 0,
						isInteger: true,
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
			} as LiteralPushLine,
			context,
			true
		);

		const facts = analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 3,
				instruction: 'call',
				arguments: [syntaxValue(classifyIdentifier('risingEdge'))],
				callTarget: { kind: 'overload', arity: 2 },
			},
			context,
			true
		);

		expect(facts.targetFunctionId).toBe(targetFunction.id);

		expect(context.stack).toEqual([]);
	});

	it('throws on float32 argument passed to float64 parameter', () => {
		const context = createStackAnalyzerTestContext();
		const targetFunction = {
			id: createFunctionId('foo64', ['float64']),
			name: 'foo64',
			signature: { parameters: [{ name: 'value', type: 'float64' }], returns: [] },
		} satisfies FunctionMetadata;
		registerFunction(context, targetFunction);
		context.stack.push({ kind: 'value', valueType: 'float', isNonZero: false });

		expect(() => {
			analyzeInstruction(
				{
					diagnosticSource: { kind: 'document' },
					lineNumber: 1,
					instruction: 'call',
					arguments: [syntaxValue(classifyIdentifier('foo64'))],
					callTarget: { kind: 'overload', arity: 1 },
				} as CompilerASTLine,
				context,
				true
			);
		}).toThrowError();
	});

	it('throws when no overload matches the stack operands', () => {
		const context = createStackAnalyzerTestContext();
		const intOverload = {
			id: 'convert__int',
			name: 'convert',
			signature: { parameters: [{ name: 'value', type: 'int' }], returns: [] },
		} satisfies FunctionMetadata;
		const floatOverload = {
			id: 'convert__float',
			name: 'convert',
			signature: { parameters: [{ name: 'value', type: 'float' }], returns: [] },
		} satisfies FunctionMetadata;
		registerFunction(context, intOverload, floatOverload);
		context.stack.push({ kind: 'value', valueType: 'float64', isNonZero: false });

		try {
			analyzeInstruction(
				{
					diagnosticSource: { kind: 'document' },
					lineNumber: 1,
					instruction: 'call',
					arguments: [syntaxValue(classifyIdentifier('convert'))],
					callTarget: { kind: 'overload', arity: 1 },
				},
				context,
				true
			);
			throw new Error('Expected FUNCTION_OVERLOAD_NO_MATCH for convert(float64), but call succeeded');
		} catch (error) {
			const message = String((error as { message?: string })?.message ?? error);
			expect(message).toContain(`${ErrorCode.FUNCTION_OVERLOAD_NO_MATCH}`);
			expect(message).toContain('Inferred call: convert(float64)');
			expect(message).toContain('Available overloads:\n- convert(float)\n- convert(int)');
		}
	});

	it('throws no-match when raw integer operands do not match pointer overloads', () => {
		const context = createStackAnalyzerTestContext();
		const floatPointerOverload = {
			id: 'wrap__float_p',
			name: 'wrap',
			signature: { parameters: [{ name: 'value', type: 'float*' }], returns: [] },
		} satisfies FunctionMetadata;
		const intPointerOverload = {
			id: 'wrap__int_p',
			name: 'wrap',
			signature: { parameters: [{ name: 'value', type: 'int*' }], returns: [] },
		} satisfies FunctionMetadata;
		registerFunction(context, floatPointerOverload, intPointerOverload);
		context.stack.push({ kind: 'value', valueType: 'int', isNonZero: false });

		try {
			analyzeInstruction(
				{
					diagnosticSource: { kind: 'document' },
					lineNumber: 1,
					instruction: 'call',
					arguments: [syntaxValue(classifyIdentifier('wrap'))],
					callTarget: { kind: 'overload', arity: 1 },
				},
				context,
				true
			);
			throw new Error('Expected FUNCTION_OVERLOAD_NO_MATCH for wrap(int), but call succeeded');
		} catch (error) {
			const message = String((error as { message?: string })?.message ?? error);
			expect(message).toContain(`${ErrorCode.FUNCTION_OVERLOAD_NO_MATCH}`);
			expect(message).toContain('Inferred call: wrap(int)');
			expect(message).toContain('Available overloads:\n- wrap(float*)\n- wrap(int*)');
		}
	});

	it('tracks pointer return types on the stack', () => {
		const context = createStackAnalyzerTestContext();
		const targetFunction = {
			id: createFunctionId('addr', []),
			name: 'addr',
			signature: { parameters: [], returns: ['float*'] },
		} satisfies FunctionMetadata;
		registerFunction(context, targetFunction);

		analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'call',
				arguments: [syntaxValue(classifyIdentifier('addr'))],
				callTarget: { kind: 'overload', arity: 0 },
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack).toHaveLength(1);
		expect(context.stack[0]).toMatchObject({
			kind: 'address',
			valueType: 'int',
			pointsTo: { baseType: 'float' },
		});
	});
});

function syntaxValue<T>(result: SyntaxResult<T>): T {
	if (!result.ok) throw new Error(result.issue.message);
	return result.value;
}
