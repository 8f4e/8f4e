import {
	ArgumentType,
	type CompilerDiagnosticLine,
	isArrayMemoryDeclarationInstructionName,
	type MemoryDeclarationLine,
	type ValidatedModuleAST,
} from '@8f4e/language-spec';
import type { MemoryLayoutPlan, PlannedMemoryDeclaration, PlannedMemoryModule } from '@8f4e/memory-planner';
import type { SyntaxResult } from '@8f4e/tokenizer';
import { describe, expect, it } from 'vitest';
import type { MemoryReferenceResolutionContext } from './context';
import { resolveMemoryReferences } from './index';
import { resolveMemoryExpressionOperand, resolveMetadataTarget } from './resolveMemoryExpressionOperand';
import { type MemoryTargetRequest, resolveMemoryTarget } from './resolveMemoryTarget';
import { tryResolveValueArgument } from './tryResolveValueArgument';

const { classifyIdentifier, parseArgument, parseCompileTimeOperand } = await import('@8f4e/tokenizer');

const valueLine: CompilerDiagnosticLine = {
	diagnosticSource: { kind: 'document' },
	lineNumber: 1,
	instruction: 'push',
};

function getAllocatedByteLength(allocationUnitCount: number): number {
	return Math.max(0, allocationUnitCount) * 4;
}

function getEndByteAddress(byteAddress: number, allocationUnitCount: number): number {
	return allocationUnitCount <= 0 ? byteAddress : byteAddress + allocationUnitCount * 4;
}

function createMemoryDeclaration(
	name: string,
	overrides: Partial<PlannedMemoryDeclaration> = {}
): PlannedMemoryDeclaration {
	const declaration = {
		id: 0,
		name,
		lineNumber: 0,
		type: 'int' as const,
		numberOfElements: 1,
		elementWordSize: 4,
		allocationUnitAddress: 0,
		allocationUnitCount: 1,
		byteAddress: 0,
		isInteger: true,
		pointerDepth: 0,
		isUnsigned: false,
		...overrides,
	};
	const firstArgument = syntaxValue(classifyIdentifier(name));
	const location = { diagnosticSource: { kind: 'document' as const }, lineNumber: declaration.lineNumber };
	const arrayInstruction = `${declaration.type}[]`;
	const source: MemoryDeclarationLine =
		declaration.numberOfElements !== 1 && isArrayMemoryDeclarationInstructionName(arrayInstruction)
			? {
					...location,
					instruction: arrayInstruction,
					arguments: [
						firstArgument,
						{ type: ArgumentType.LITERAL, value: declaration.numberOfElements, isInteger: true },
					],
				}
			: { ...location, instruction: declaration.type, arguments: [firstArgument] };

	return {
		...declaration,
		source: overrides.source ?? source,
		elementByteLength: declaration.numberOfElements * declaration.elementWordSize,
		allocatedByteLength: getAllocatedByteLength(declaration.allocationUnitCount),
		endByteAddress: declaration.byteAddress + declaration.numberOfElements * declaration.elementWordSize,
	};
}

function createPlannedModule(
	id: string,
	memory: Record<string, PlannedMemoryDeclaration>,
	overrides: Partial<PlannedMemoryModule> = {}
): PlannedMemoryModule {
	const declarations = Object.values(memory);
	declarations.forEach((declaration, index) => {
		declaration.id = index;
	});
	const module = {
		id,
		lineNumber: 0,
		byteAddress: 24,
		allocationUnitCount: 5,
		memory,
		declarations,
		...overrides,
	};

	return {
		...module,
		allocatedByteLength: getAllocatedByteLength(module.allocationUnitCount),
		endByteAddress: getEndByteAddress(module.byteAddress, module.allocationUnitCount),
	} as PlannedMemoryModule;
}

function createMemoryPlan(moduleList: readonly PlannedMemoryModule[]): MemoryLayoutPlan {
	return {
		modules: Object.fromEntries(moduleList.map(module => [module.id, module])),
		moduleList,
	};
}

function createTestContext(
	currentModule: PlannedMemoryModule,
	overrides: Partial<MemoryReferenceResolutionContext> = {}
): MemoryReferenceResolutionContext {
	return {
		memoryPlan: createMemoryPlan([currentModule]),
		memoryAliases: new Map(),
		referenceSlots: Object.create(null),
		currentModule,
		pointerMetadata: {},
		locals: {},
		...overrides,
	} as MemoryReferenceResolutionContext;
}

function withRemoteModules(
	context: MemoryReferenceResolutionContext,
	remoteModules: readonly PlannedMemoryModule[]
): MemoryReferenceResolutionContext {
	const currentModule = context.currentModule;
	return {
		...context,
		memoryPlan: createMemoryPlan([...(currentModule ? [currentModule] : []), ...remoteModules]),
	};
}

function noConstantReferences() {
	return {
		modules: [],
		constants: [],
		functions: [],
	};
}

describe('resolveMemoryReferences', () => {
	it('resolves memory references across a sub-program AST using the memory plan', () => {
		const moduleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'module',
			arguments: [syntaxValue(classifyIdentifier('main'))],
		};
		const pushLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'push',
			arguments: [syntaxValue(parseArgument('&buffer+4'))],
		};
		const ast = {
			type: 'module',
			id: 'main',
			lines: [moduleLine, pushLine],
			moduleLine,
		} as unknown as ValidatedModuleAST;
		const buffer = createMemoryDeclaration('buffer', {
			lineNumber: 3,
			type: 'int',
			numberOfElements: 4,
			elementWordSize: 4,
			allocationUnitAddress: 4,
			allocationUnitCount: 4,
			byteAddress: 16,
		});
		const memoryPlan = createMemoryPlan([
			createPlannedModule('main', { buffer }, { byteAddress: 16, allocationUnitCount: 4 }),
		]);

		const result = resolveMemoryReferences({
			ast: {
				modules: [ast],
				constants: [],
				functions: [],
			},
			memoryPlan,
			memoryAliases: new Map(),
			projectMemoryInitializerScopes: [],
			constantReferences: noConstantReferences(),
		});

		expect(result.references.modules[0].lineFacts[1]?.arguments?.[0]).toEqual({
			type: ArgumentType.LITERAL,
			value: 20,
			isInteger: true,
			address: {
				safeRange: {
					source: 'memory-start',
					byteAddress: 20,
					safeByteLength: 12,
					moduleId: 'main',
					memoryId: 0,
				},
			},
		});
		expect(ast.lines[1]).toBe(pushLine);
	});

	it.each([0, 1, 4])('preserves a known pointee count of %i from a pointer declaration default', count => {
		const moduleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'module',
			arguments: [syntaxValue(classifyIdentifier('main'))],
		};
		const samplesLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'float[]',
			arguments: [
				syntaxValue(classifyIdentifier('samples')),
				{ type: ArgumentType.LITERAL, value: count, isInteger: true },
			],
		} as const;
		const pointerLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 3,
			instruction: 'float*',
			arguments: [syntaxValue(classifyIdentifier('ptr')), syntaxValue(classifyIdentifier('&samples'))],
		} as const;
		const pushLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 4,
			instruction: 'push',
			arguments: [syntaxValue(classifyIdentifier('count(*ptr)'))],
		};
		const ast = {
			type: 'module',
			id: 'main',
			lines: [moduleLine, samplesLine, pointerLine, pushLine],
			moduleLine,
		} as unknown as ValidatedModuleAST;
		const samples = createMemoryDeclaration('samples', {
			source: samplesLine,
			lineNumber: 2,
			type: 'float',
			numberOfElements: count,
			elementWordSize: 4,
			allocationUnitAddress: 4,
			allocationUnitCount: count,
			byteAddress: 16,
			isInteger: false,
		});
		const ptr = createMemoryDeclaration('ptr', {
			source: pointerLine,
			lineNumber: 3,
			type: 'float*',
			allocationUnitAddress: 8,
			byteAddress: 32,
			pointeeBaseType: 'float',
			pointerDepth: 1,
		});
		const memoryPlan = createMemoryPlan([
			createPlannedModule('main', { samples, ptr }, { byteAddress: 16, allocationUnitCount: 5 }),
		]);

		const result = resolveMemoryReferences({
			ast: {
				modules: [ast],
				constants: [],
				functions: [],
			},
			memoryPlan,
			memoryAliases: new Map(),
			projectMemoryInitializerScopes: [],
			constantReferences: noConstantReferences(),
		});

		expect(result.references.modules[0].lineFacts[3]?.arguments?.[0]).toEqual({
			type: ArgumentType.LITERAL,
			value: count,
			isInteger: true,
		});
	});

	it('applies constant facts before resolving memory references', () => {
		const moduleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'module',
			arguments: [syntaxValue(classifyIdentifier('main'))],
		};
		const pushLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'push',
			arguments: [syntaxValue(parseArgument('&buffer+OFFSET'))],
		};
		const ast = {
			type: 'module',
			id: 'main',
			lines: [moduleLine, pushLine],
			moduleLine,
		} as unknown as ValidatedModuleAST;
		const buffer = createMemoryDeclaration('buffer', {
			lineNumber: 3,
			type: 'int',
			numberOfElements: 4,
			elementWordSize: 4,
			allocationUnitAddress: 4,
			allocationUnitCount: 4,
			byteAddress: 16,
		});
		const memoryPlan = createMemoryPlan([
			createPlannedModule('main', { buffer }, { byteAddress: 16, allocationUnitCount: 4 }),
		]);

		const result = resolveMemoryReferences({
			ast: {
				modules: [ast],
				constants: [],
				functions: [],
			},
			memoryPlan,
			memoryAliases: new Map(),
			projectMemoryInitializerScopes: [],
			constantReferences: {
				modules: [
					{
						lineFacts: [
							undefined,
							{
								arguments: [syntaxValue(parseArgument('&buffer+4'))],
							},
						],
					},
				],
				constants: [],
				functions: [],
			},
		});

		expect(pushLine.arguments[0]).toEqual(syntaxValue(parseArgument('&buffer+OFFSET')));
		expect(result.references.modules[0].lineFacts[1]?.arguments?.[0]).toMatchObject({
			type: ArgumentType.LITERAL,
			value: 20,
		});
	});

	it('resolves group aliases without changing source identifiers', () => {
		const moduleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'module',
			arguments: [syntaxValue(classifyIdentifier('consumer'))],
		};
		const pointerLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'int*',
			arguments: [syntaxValue(classifyIdentifier('pointer')), syntaxValue(classifyIdentifier('&audio:level'))],
		} as const;
		const referenceLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 3,
			instruction: 'int&',
			arguments: [syntaxValue(classifyIdentifier('level')), syntaxValue(classifyIdentifier('&audio:level'))],
		};
		const endAddressLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 4,
			instruction: 'push',
			arguments: [syntaxValue(classifyIdentifier('end(*level)'))],
		};
		const countLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 5,
			instruction: 'push',
			arguments: [syntaxValue(classifyIdentifier('count(*level)'))],
		};
		const expressionLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 6,
			instruction: 'push',
			arguments: [syntaxValue(parseArgument('sizeof(*level)+1'))],
		};
		const ast = {
			type: 'module',
			id: 'consumer',
			lines: [moduleLine, pointerLine, referenceLine, endAddressLine, countLine, expressionLine],
			moduleLine,
		} as unknown as ValidatedModuleAST;
		const pointer = createMemoryDeclaration('pointer', {
			source: pointerLine,
			type: 'int*',
			byteAddress: 16,
			pointeeBaseType: 'int',
			pointerDepth: 1,
		});
		const value = createMemoryDeclaration('value', {
			byteAddress: 64,
			numberOfElements: 8,
			elementWordSize: 4,
			allocationUnitCount: 8,
		});
		const memoryPlan = createMemoryPlan([
			createPlannedModule('consumer', { pointer }, { byteAddress: 16, allocationUnitCount: 1 }),
			createPlannedModule('audio/source', { value }, { byteAddress: 64, allocationUnitCount: 8 }),
		]);
		const memoryAliases = new Map([
			['audio', new Map([['level', { targetModuleId: 'audio/source', targetMemoryId: 'value' }]])],
		]);

		const result = resolveMemoryReferences({
			ast: { modules: [ast], constants: [], functions: [] },
			memoryPlan,
			memoryAliases,
			projectMemoryInitializerScopes: [],
			constantReferences: noConstantReferences(),
		});

		expect(pointerLine.arguments[1]).toMatchObject({
			value: '&audio:level',
			targetModuleId: 'audio',
			targetMemoryId: 'level',
		});
		expect(result.references.modules[0].lineFacts[1]?.arguments?.[1]).toMatchObject({
			type: ArgumentType.LITERAL,
			value: 64,
			address: { safeRange: { moduleId: 'audio/source', memoryId: 0 } },
		});
		expect(result.references.modules[0].lineFacts[3]?.arguments?.[0]).toMatchObject({
			type: ArgumentType.LITERAL,
			value: value.endByteAddress,
			address: { safeRange: { moduleId: 'audio/source', memoryId: 0 } },
		});
		expect(result.references.modules[0].lineFacts[4]?.arguments?.[0]).toMatchObject({
			type: ArgumentType.LITERAL,
			value: 8,
		});
		expect(result.references.modules[0].lineFacts[5]?.arguments?.[0]).toMatchObject({
			type: ArgumentType.LITERAL,
			value: 5,
		});
		expect(result.references.pointerMetadataByModuleId.consumer[pointer.id]).toEqual({
			pointeeElementCount: 8,
		});
	});
});

describe('min/max result types', () => {
	const createFloat64Memory = () => ({
		value: createMemoryDeclaration('value', {
			type: 'float64',
			elementWordSize: 8,
			allocationUnitCount: 2,
			isInteger: false,
			isFloat64: true,
		}),
		doubles: createMemoryDeclaration('doubles', {
			type: 'float64',
			numberOfElements: 2,
			elementWordSize: 8,
			allocationUnitCount: 4,
			isInteger: false,
			isFloat64: true,
		}),
	});
	const context = withRemoteModules(
		createTestContext(
			createPlannedModule('main', {
				...createFloat64Memory(),
				single: createMemoryDeclaration('single', { type: 'float', isInteger: false }),
				integer: createMemoryDeclaration('integer', { type: 'int16u', elementWordSize: 2, isUnsigned: true }),
				pointer: createMemoryDeclaration('pointer', {
					type: 'float64*',
					pointeeBaseType: 'float64',
					pointerDepth: 1,
				}),
			})
		),
		[createPlannedModule('source', createFloat64Memory())]
	);

	it.each(['value', 'doubles', 'source:value', 'source:doubles'])('preserves float64 min/max types for %s', target => {
		for (const [query, expected] of [
			['min', -Number.MAX_VALUE],
			['max', Number.MAX_VALUE],
		] as const) {
			expect(tryResolveValueArgument(context, syntaxValue(parseArgument(`${query}(${target})`)), valueLine)).toEqual({
				value: expected,
				isInteger: false,
				isFloat64: true,
			});
		}
	});

	it.each([
		['single', -3.4028234663852886e38, 3.4028234663852886e38, false],
		['integer', 0, 65535, true],
		['pointer', -2147483648, 2147483647, true],
	] as const)('preserves existing min/max types for %s', (target, min, max, isInteger) => {
		expect(tryResolveValueArgument(context, syntaxValue(parseArgument(`min(${target})`)), valueLine)).toEqual({
			value: min,
			isInteger,
		});
		expect(tryResolveValueArgument(context, syntaxValue(parseArgument(`max(${target})`)), valueLine)).toEqual({
			value: max,
			isInteger,
		});
	});

	it.each([
		['min', -Number.MAX_VALUE / 2],
		['max', Number.MAX_VALUE / 2],
	] as const)('preserves float64 when folding %s(value)/2', (query, expected) => {
		expect(tryResolveValueArgument(context, syntaxValue(parseArgument(`${query}(value)/2`)), valueLine)).toEqual({
			value: expected,
			isInteger: false,
			isFloat64: true,
		});
	});
});

describe('tryResolveValueArgument', () => {
	const samples = createMemoryDeclaration('samples', {
		byteAddress: 32,
		numberOfElements: 8,
		elementWordSize: 2,
		allocationUnitCount: 4,
	});
	const floatBuf = createMemoryDeclaration('floatBuf', {
		numberOfElements: 4,
		elementWordSize: 4,
		isInteger: false,
		type: 'float',
	});
	const floatPtr = createMemoryDeclaration('floatPtr', {
		numberOfElements: 1,
		elementWordSize: 4,
		isInteger: true,
		pointeeBaseType: 'float',
		pointerDepth: 1,
		type: 'float*',
	});
	const mainModule = createPlannedModule('main', {
		samples,
		floatBuf,
		floatPtr,
	});
	const mockContext = createTestContext(mainModule, {
		pointerMetadata: {
			main: {
				[floatPtr.id]: {
					pointeeElementCount: 4,
				},
			},
		},
	});

	it('resolves memory expression operands without resolving constant identifiers', () => {
		expect(
			resolveMemoryExpressionOperand(syntaxValue(parseCompileTimeOperand('sizeof(samples)')), mockContext, valueLine)
		).toEqual({
			value: 2,
			isInteger: true,
		});
		expect(
			resolveMemoryExpressionOperand(syntaxValue(parseCompileTimeOperand('SIZE')), mockContext, valueLine)
		).toBeUndefined();
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('SIZE')), valueLine)).toBeUndefined();
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('SIZE*2')), valueLine)).toBeUndefined();
	});

	it('resolves sizeof(name) * literal', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(samples)*2')), valueLine)).toEqual({
			value: 4,
			isInteger: true,
		});
	});

	it('resolves literal * sizeof(name)', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('123*sizeof(samples)')), valueLine)).toEqual({
			value: 246,
			isInteger: true,
		});
	});

	it('resolves count(name) * literal', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('count(samples)*2')), valueLine)).toEqual({
			value: 16,
			isInteger: true,
		});
	});

	it('applies explicit rounding after resolving memory expressions', () => {
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('round(count(samples)/3)')), valueLine)
		).toEqual({
			value: 3,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('floor(count(samples)/3)')), valueLine)
		).toEqual({
			value: 2,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('ceil(sizeof(samples))')), valueLine)
		).toEqual({
			value: 2,
			isInteger: true,
		});
	});

	it('resolves local memory metadata queries', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('count(*floatPtr)')), valueLine)).toEqual({
			value: 4,
			isInteger: true,
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(*floatPtr)')), valueLine)).toEqual({
			value: 4,
			isInteger: true,
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('max(*floatPtr)')), valueLine)).toEqual({
			value: 3.4028234663852886e38,
			isInteger: false,
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('min(*floatPtr)')), valueLine)).toEqual({
			value: -3.4028234663852886e38,
			isInteger: false,
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('max(samples)')), valueLine)).toEqual({
			value: 32767,
			isInteger: true,
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('min(samples)')), valueLine)).toEqual({
			value: -32768,
			isInteger: true,
		});
	});

	it('returns undefined for unresolved local memory metadata queries', () => {
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(missing)')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('count(missing)')), valueLine)
		).toBeUndefined();
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('max(missing)')), valueLine)).toBeUndefined();
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('min(missing)')), valueLine)).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(*missing)')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('max(*missing)')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('min(*missing)')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('count(*missing)')), valueLine)
		).toBeUndefined();
	});

	it('returns undefined for unresolved or chained expressions', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('MISSING')), valueLine)).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('SIZE/2/2')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('SIZE*2/2')), valueLine)
		).toBeUndefined();
	});

	it('resolves intermodule sizeof expressions', () => {
		const buffer = createMemoryDeclaration('buffer', {
			numberOfElements: 4,
			elementWordSize: 2,
		});
		const intermodularNamespace = withRemoteModules(mockContext, [createPlannedModule('source', { buffer })]);

		expect(
			tryResolveValueArgument(intermodularNamespace, syntaxValue(parseArgument('2*sizeof(source:buffer)')), valueLine)
		).toEqual({
			value: 4,
			isInteger: true,
		});
	});

	it('treats max(*localDoublePointer) as an integer-valued pointer slot even for float pointees', () => {
		const localPointerContext = {
			...mockContext,
			locals: {
				floatPtrPtr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'float64',
					pointerDepth: 2,
				},
			},
		} as unknown as MemoryReferenceResolutionContext;

		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('max(*floatPtrPtr)')), valueLine)
		).toEqual({
			value: 2147483647,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('min(*floatPtrPtr)')), valueLine)
		).toEqual({
			value: -2147483648,
			isInteger: true,
		});
	});

	it('resolves pointee metadata from local pointer bindings', () => {
		const localPointerContext = {
			...mockContext,
			locals: {
				localFloatPtr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'float',
					pointerDepth: 1,
					pointeeElementCount: 7,
				},
			},
		} as unknown as MemoryReferenceResolutionContext;

		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('count(*localFloatPtr)')), valueLine)
		).toEqual({
			value: 7,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('sizeof(*localFloatPtr)')), valueLine)
		).toEqual({
			value: 4,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('max(*localFloatPtr)')), valueLine)
		).toEqual({
			value: 3.4028234663852886e38,
			isInteger: false,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('min(*localFloatPtr)')), valueLine)
		).toEqual({
			value: -3.4028234663852886e38,
			isInteger: false,
		});
	});

	it('does not resolve count(*localPointer) without element count metadata', () => {
		const localPointerContext = {
			...mockContext,
			locals: {
				localFloatPtr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'float',
					pointerDepth: 1,
				},
			},
		} as unknown as MemoryReferenceResolutionContext;

		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('count(*localFloatPtr)')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('sizeof(*localFloatPtr)')), valueLine)
		).toEqual({
			value: 4,
			isInteger: true,
		});
	});

	it('resolves non-word-sized pointee widths from local pointer bindings', () => {
		const localPointerContext = {
			...mockContext,
			locals: {
				int8Ptr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'int8',
					pointerDepth: 1,
				},
				int16Ptr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'int16',
					pointerDepth: 1,
				},
				float64Ptr: {
					kind: 'value',
					valueType: 'int',
					pointeeBaseType: 'float64',
					pointerDepth: 1,
				},
			},
		} as unknown as MemoryReferenceResolutionContext;

		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('sizeof(*int8Ptr)')), valueLine)
		).toEqual({
			value: 1,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('sizeof(*int16Ptr)')), valueLine)
		).toEqual({
			value: 2,
			isInteger: true,
		});
		expect(
			tryResolveValueArgument(localPointerContext, syntaxValue(parseArgument('sizeof(*float64Ptr)')), valueLine)
		).toEqual({
			value: 8,
			isInteger: true,
		});
	});

	it('resolves explicit value expression nodes', () => {
		expect(
			tryResolveValueArgument(
				mockContext,
				{
					type: ArgumentType.COMPILE_TIME_EXPRESSION,
					left: syntaxValue(parseCompileTimeOperand('2')),
					operator: '*',
					right: syntaxValue(parseCompileTimeOperand('sizeof(samples)')),
				},
				valueLine
			)
		).toEqual({
			value: 4,
			isInteger: true,
		});
	});

	it('resolves exponentiation with sizeof: sizeof(name)^literal', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(samples)^2')), valueLine)).toEqual({
			value: 4,
			isInteger: true,
		});
	});

	it('resolves addition with sizeof: sizeof(name)+1', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(samples)+1')), valueLine)).toEqual({
			value: 3,
			isInteger: true,
		});
	});

	it('resolves subtraction with sizeof: sizeof(name)-1', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(samples)-1')), valueLine)).toEqual({
			value: 1,
			isInteger: true,
		});
	});

	it('resolves intermodule start-address reference (&module:memory) once module is laid out', () => {
		const buffer = createMemoryDeclaration('buffer', {
			byteAddress: 8,
			allocationUnitCount: 4,
			numberOfElements: 4,
			elementWordSize: 4,
		});
		const laidOutNamespace = withRemoteModules(mockContext, [
			createPlannedModule('source', { buffer }, { byteAddress: 8, allocationUnitCount: 4 }),
		]);

		expect(
			tryResolveValueArgument(laidOutNamespace, syntaxValue(classifyIdentifier('&source:buffer')), valueLine)
		).toEqual({
			value: 8,
			isInteger: true,
			address: {
				safeRange: {
					source: 'memory-start',
					byteAddress: 8,
					safeByteLength: 16,
					moduleId: 'source',
					memoryId: 0,
				},
			},
		});
	});

	it('resolves intermodule end-address reference (end(module:memory)) once module is laid out', () => {
		const buffer = createMemoryDeclaration('buffer', {
			byteAddress: 8,
			allocationUnitCount: 4,
			numberOfElements: 4,
			elementWordSize: 4,
		});
		const laidOutNamespace = withRemoteModules(mockContext, [
			createPlannedModule('source', { buffer }, { byteAddress: 8, allocationUnitCount: 4 }),
		]);

		// End address = byteAddress + element count * element size = 8 + 4 * 4 = 24
		expect(
			tryResolveValueArgument(laidOutNamespace, syntaxValue(classifyIdentifier('end(source:buffer)')), valueLine)
		).toEqual({
			value: 24,
			isInteger: true,
			address: {
				safeRange: {
					source: 'memory-end',
					byteAddress: 24,
					safeByteLength: 0,
					moduleId: 'source',
					memoryId: 0,
				},
			},
		});
	});

	it('resolves intermodule module-base start-address (&module:) once module is laid out', () => {
		const laidOutNamespace = withRemoteModules(mockContext, [
			createPlannedModule('source', {}, { byteAddress: 12, allocationUnitCount: 3 }),
		]);

		expect(tryResolveValueArgument(laidOutNamespace, syntaxValue(classifyIdentifier('&source:')), valueLine)).toEqual({
			value: 12,
			isInteger: true,
			address: {
				safeRange: {
					source: 'module-start',
					byteAddress: 12,
					safeByteLength: 12,
					moduleId: 'source',
				},
			},
		});
	});

	it('resolves intermodule module-base end-address (end(module:)) once module is laid out', () => {
		const laidOutNamespace = withRemoteModules(mockContext, [
			createPlannedModule('source', {}, { byteAddress: 12, allocationUnitCount: 3 }),
		]);

		// End address = 12 + 3 * 4 = 24
		expect(
			tryResolveValueArgument(laidOutNamespace, syntaxValue(classifyIdentifier('end(source:)')), valueLine)
		).toEqual({
			value: 24,
			isInteger: true,
			address: {
				safeRange: {
					source: 'module-end',
					byteAddress: 24,
					safeByteLength: 0,
					moduleId: 'source',
				},
			},
		});
	});

	it('returns undefined for missing intermodule address references', () => {
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('&source:buffer')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('&source:')), valueLine)
		).toBeUndefined();
	});

	it('returns undefined for unresolved intermodule nth references', () => {
		const laidOutNamespace = withRemoteModules(mockContext, [
			createPlannedModule('source', {}, { byteAddress: 8, allocationUnitCount: 4 }),
		]);

		expect(
			tryResolveValueArgument(laidOutNamespace, syntaxValue(classifyIdentifier('&source:99')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('&source:99')), valueLine)
		).toBeUndefined();
	});

	it('resolves current-module shorthands from compilation context', () => {
		expect(tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('&this')), valueLine)).toEqual({
			value: 24,
			isInteger: true,
			address: {
				safeRange: {
					source: 'module-start',
					byteAddress: 24,
					safeByteLength: 20,
					moduleId: 'main',
				},
			},
		});
		expect(tryResolveValueArgument(mockContext, syntaxValue(classifyIdentifier('end(this)')), valueLine)).toEqual({
			value: 44,
			isInteger: true,
			address: {
				safeRange: {
					source: 'module-end',
					byteAddress: 44,
					safeByteLength: 0,
					moduleId: 'main',
				},
			},
		});
	});

	it('returns undefined for current-module shorthands without a current planned module', () => {
		const contextWithoutCurrentModule = {
			...mockContext,
			currentModule: undefined,
		} as unknown as MemoryReferenceResolutionContext;

		expect(
			tryResolveValueArgument(contextWithoutCurrentModule, syntaxValue(classifyIdentifier('&this')), valueLine)
		).toBeUndefined();
		expect(
			tryResolveValueArgument(contextWithoutCurrentModule, syntaxValue(classifyIdentifier('end(this)')), valueLine)
		).toBeUndefined();
	});

	it('keeps address metadata when adding an in-range integer offset to an address expression', () => {
		const arr = createMemoryDeclaration('arr', {
			byteAddress: 16,
			allocationUnitCount: 4,
			numberOfElements: 4,
			elementWordSize: 4,
		});
		const addressContext = createTestContext(createPlannedModule('main', { arr }));

		expect(tryResolveValueArgument(addressContext, syntaxValue(parseArgument('&arr+4')), valueLine)).toEqual({
			value: 20,
			isInteger: true,
			address: {
				safeRange: {
					source: 'memory-start',
					byteAddress: 20,
					safeByteLength: 12,
					moduleId: 'main',
					memoryId: 0,
				},
			},
		});
	});

	it('keeps address metadata when adding an address expression to an integer offset', () => {
		const arr = createMemoryDeclaration('arr', {
			byteAddress: 16,
			allocationUnitCount: 4,
			numberOfElements: 4,
			elementWordSize: 4,
		});
		const addressContext = createTestContext(createPlannedModule('main', { arr }));

		expect(tryResolveValueArgument(addressContext, syntaxValue(parseArgument('4+&arr')), valueLine)).toEqual({
			value: 20,
			isInteger: true,
			address: {
				safeRange: {
					source: 'memory-start',
					byteAddress: 20,
					safeByteLength: 12,
					moduleId: 'main',
					memoryId: 0,
				},
			},
		});
	});

	it('drops address metadata when address expression arithmetic leaves the known safe range', () => {
		const arr = createMemoryDeclaration('arr', {
			byteAddress: 16,
			allocationUnitCount: 4,
			numberOfElements: 4,
			elementWordSize: 4,
		});
		const addressContext = createTestContext(createPlannedModule('main', { arr }));

		expect(tryResolveValueArgument(addressContext, syntaxValue(parseArgument('&arr+1024')), valueLine)).toEqual({
			value: 1040,
			isInteger: true,
		});
		expect(tryResolveValueArgument(addressContext, syntaxValue(parseArgument('&arr-4')), valueLine)).toEqual({
			value: 12,
			isInteger: true,
		});
	});

	it('returns undefined for division by zero and non-identifier arguments', () => {
		expect(
			tryResolveValueArgument(mockContext, syntaxValue(parseArgument('sizeof(samples)/0')), valueLine)
		).toBeUndefined();
		expect(tryResolveValueArgument(mockContext, syntaxValue(parseArgument('123')), valueLine)).toBeUndefined();
	});
});

describe('metadata query compatibility', () => {
	const queries = ['count', 'sizeof', 'max', 'min'] as const;
	const samples = createMemoryDeclaration('samples', {
		type: 'int16u',
		numberOfElements: 7,
		elementWordSize: 2,
		isUnsigned: true,
	});
	const main = createPlannedModule('main', { samples });
	const source = createPlannedModule('audio/source', { samples });
	const context = createTestContext(main, {
		memoryPlan: createMemoryPlan([main, source]),
		memoryAliases: new Map([
			['audio', new Map([['exported', { targetModuleId: 'audio/source', targetMemoryId: 'samples' }]])],
		]),
	});
	const targetRequests: [MemoryTargetRequest, string][] = [
		[{ scope: 'local', targetMemoryId: 'samples' }, 'main'],
		[{ scope: 'intermodule', targetModuleId: 'this', targetMemoryId: 'samples' }, 'main'],
		[{ scope: 'intermodule', targetModuleId: 'this', targetMemoryIndex: 0 }, 'main'],
		[{ scope: 'intermodule', targetModuleId: 'audio/source', targetMemoryId: 'samples' }, 'audio/source'],
		[{ scope: 'intermodule', targetModuleId: 'audio/source', targetMemoryIndex: 0 }, 'audio/source'],
		[{ scope: 'intermodule', targetModuleId: 'audio', targetMemoryId: 'exported' }, 'audio/source'],
	];

	it.each(targetRequests)('resolves %j to the canonical backing objects', (request, moduleId) => {
		const target = resolveMemoryTarget(request, context);
		expect(target?.targetModule).toBe(context.memoryPlan.modules[moduleId]);
		expect(target?.targetMemory).toBe(context.memoryPlan.modules[moduleId].memory.samples);
	});

	it('resolves one canonical target independently of the query kind', () => {
		expect(resolveMetadataTarget({ scope: 'local', targetMemoryId: 'samples', dereferenceDepth: 0 }, context)).toEqual({
			kind: 'memory',
			memory: samples,
		});
		expect(
			resolveMetadataTarget(
				{ scope: 'intermodule', targetModuleId: 'audio', targetMemoryId: 'exported', dereferenceDepth: 0 },
				context
			)
		).toEqual({
			kind: 'memory',
			memory: samples,
		});
		expect(
			resolveMetadataTarget({ scope: 'local', targetMemoryId: 'missing', dereferenceDepth: 0 }, context)
		).toBeUndefined();
	});

	it('collects pointer facts once in memory-before-local order', () => {
		const pointer = createMemoryDeclaration('ptr', { pointeeBaseType: 'int8', pointerDepth: 1 });
		const local = { isInteger: true, pointeeBaseType: 'float64', pointerDepth: 1, pointeeElementCount: 3 } as const;
		const pointerContext = createTestContext(createPlannedModule('main', { ptr: pointer }), {
			pointerMetadata: { main: { [pointer.id]: { pointeeElementCount: 1 } } },
			locals: { ptr: local, localOnly: local },
		});
		expect(
			resolveMetadataTarget({ scope: 'local', targetMemoryId: 'ptr', dereferenceDepth: 1 }, pointerContext)
		).toEqual({
			kind: 'pointer',
			pointers: [{ ...pointer, pointeeElementCount: 1 }, local],
		});
		expect(
			resolveMetadataTarget({ scope: 'local', targetMemoryId: 'localOnly', dereferenceDepth: 1 }, pointerContext)
		).toEqual({
			kind: 'pointer',
			pointers: [local],
		});
	});

	it.each(['samples', 'this:samples', 'audio/source:samples', 'audio:exported'])(
		'resolves all queries for %s through the same memory facts',
		target => {
			for (const [index, query] of queries.entries()) {
				expect(
					resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(${target})`)), context, valueLine)
				).toEqual({
					value: [7, 2, 65535, 0][index],
					isInteger: true,
				});
			}
		}
	);

	it.each(['missing', 'missing:samples', 'audio/source:missing', '*missing'])(
		'keeps %s unresolved for every query',
		target => {
			for (const query of queries) {
				expect(
					resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(${target})`)), context, valueLine)
				).toBeUndefined();
			}
		}
	);

	it.each([
		['int8', 1, 127, -128, true],
		['int8u', 1, 255, 0, true],
		['int16', 2, 32767, -32768, true],
		['int16u', 2, 65535, 0, true],
		['int', 4, 2147483647, -2147483648, true],
		['float', 4, 3.4028234663852886e38, -3.4028234663852886e38, false],
		['float64', 8, Number.MAX_VALUE, -Number.MAX_VALUE, false],
	] as const)('uses identical memory and local pointer metadata for %s', (baseType, size, max, min, isInteger) => {
		const pointer = createMemoryDeclaration('memoryPtr', { pointeeBaseType: baseType, pointerDepth: 1 });
		const pointerContext = createTestContext(createPlannedModule('main', { memoryPtr: pointer }), {
			pointerMetadata: { main: { [pointer.id]: { pointeeElementCount: 1 } } },
			locals: { localPtr: { isInteger: true, pointeeBaseType: baseType, pointerDepth: 1, pointeeElementCount: 1 } },
		});
		for (const target of ['memoryPtr', 'localPtr']) {
			for (const [index, query] of queries.entries()) {
				expect(
					resolveMemoryExpressionOperand(
						syntaxValue(classifyIdentifier(`${query}(*${target})`)),
						pointerContext,
						valueLine
					)
				).toEqual({
					value: [1, size, max, min][index],
					isInteger: index < 2 || isInteger,
					...(baseType === 'float64' && index >= 2 ? { isFloat64: true } : {}),
				});
			}
		}
	});

	it.each([0, 1, 8, undefined])('preserves count %s and one-star pointer-slot semantics for double pointers', count => {
		const pointer = createMemoryDeclaration('ptr', { pointeeBaseType: 'float64', pointerDepth: 2 });
		for (const storage of ['memory', 'local']) {
			const pointerContext = createTestContext(
				createPlannedModule('main', storage === 'memory' ? { ptr: pointer } : {}),
				{
					pointerMetadata: { main: { [pointer.id]: { pointeeElementCount: count } } },
					locals:
						storage === 'local'
							? { ptr: { isInteger: true, pointeeBaseType: 'float64', pointerDepth: 2, pointeeElementCount: count } }
							: {},
				}
			);
			for (const [index, query] of queries.entries()) {
				const result = resolveMemoryExpressionOperand(
					syntaxValue(classifyIdentifier(`${query}(*ptr)`)),
					pointerContext,
					valueLine
				);
				expect(result).toEqual(
					index === 0 && count === undefined
						? undefined
						: { value: [count, 4, 2147483647, -2147483648][index], isInteger: true }
				);
			}
		}
	});

	it('preserves memory precedence and the local known-count fallback', () => {
		const pointer = createMemoryDeclaration('ptr', { pointeeBaseType: 'int8', pointerDepth: 1 });
		const pointerContext = createTestContext(createPlannedModule('main', { ptr: pointer }), {
			locals: { ptr: { isInteger: true, pointeeBaseType: 'float64', pointerDepth: 1, pointeeElementCount: 3 } },
		});
		for (const [index, query] of queries.entries()) {
			expect(
				resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(*ptr)`)), pointerContext, valueLine)
			).toEqual({
				value: [3, 1, 127, -128][index],
				isInteger: true,
			});
		}
		pointerContext.pointerMetadata = { main: { [pointer.id]: { pointeeElementCount: 0 } } };
		expect(
			resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier('count(*ptr)')), pointerContext, valueLine)
		).toEqual({
			value: 0,
			isInteger: true,
		});
	});

	it('preserves nonpointer memory results and rejects scalar locals as pointee targets', () => {
		const scalarContext = { ...context, locals: { scalar: { isInteger: true } } };
		for (const query of queries) {
			expect(
				resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(*scalar)`)), scalarContext, valueLine)
			).toBeUndefined();
			expect(
				resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(scalar)`)), scalarContext, valueLine)
			).toBeUndefined();
			expect(
				resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(*samples)`)), scalarContext, valueLine)
			).toEqual(query === 'count' ? undefined : { value: 0, isInteger: query === 'sizeof' });
		}
	});

	it('leaves currently unsupported second-star metadata queries unresolved', () => {
		const pointerContext = createTestContext(
			createPlannedModule('main', {
				ptr: createMemoryDeclaration('ptr', { pointeeBaseType: 'float64', pointerDepth: 2 }),
			})
		);
		for (const query of queries) {
			expect(
				resolveMemoryExpressionOperand(syntaxValue(classifyIdentifier(`${query}(**ptr)`)), pointerContext, valueLine)
			).toBeUndefined();
		}
	});
});

function syntaxValue<T>(result: SyntaxResult<T>): T {
	if (!result.ok) throw new Error(result.issue.message);
	return result.value;
}
