import {
	type ConstantsAST,
	createFunctionId,
	type FunctionAST,
	type FunctionSignature,
	type ModuleAST,
} from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { type ResolveMemoryReferencesInput, resolveMemoryReferences } from '../src';

type MemoryReferenceResolverIntegrationInput = ResolveMemoryReferencesInput<ModuleAST, ConstantsAST, FunctionAST>;

describe('resolveMemoryReferences integration', () => {
	it('resolves sub-program-level memory references from pass-shaped fixtures', () => {
		const mainModuleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'module',
			arguments: [{ type: 'identifier', value: 'main', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const samplesDeclarationLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'float[]',
			arguments: [
				{ type: 'identifier', value: 'samples', referenceKind: 'plain', scope: 'local' },
				{ type: 'literal', value: 4, isInteger: true },
			],
		} as const;
		const samplesStartReference = {
			type: 'identifier',
			value: '&samples',
			referenceKind: 'memory-reference',
			scope: 'local',
			targetMemoryId: 'samples',
		} as const;
		const pointerDeclarationLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 3,
			instruction: 'float*',
			arguments: [{ type: 'identifier', value: 'ptr', referenceKind: 'plain', scope: 'local' }, samplesStartReference],
		} as const;
		const localAddressExpressionLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 4,
			instruction: 'push',
			arguments: [
				{
					type: 'compile_time_expression',
					left: samplesStartReference,
					operator: '+',
					right: { type: 'literal', value: 4, isInteger: true },
				},
			],
		} as const;
		const pointeeCountLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 5,
			instruction: 'push',
			arguments: [
				{
					type: 'identifier',
					value: 'count(*ptr)',
					referenceKind: 'pointee-element-count',
					scope: 'local',
					targetMemoryId: 'ptr',
					isPointee: true,
				},
			],
		} as const;
		const audioReferenceLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 6,
			instruction: 'int16u&',
			arguments: [
				{ type: 'identifier', value: 'audioSamples', referenceKind: 'plain', scope: 'local' },
				{
					type: 'identifier',
					value: '&audio:samples',
					referenceKind: 'intermodular-reference',
					scope: 'intermodule',
					targetModuleId: 'audio',
					targetMemoryId: 'samples',
				},
			],
		} as const;
		const audioAddressLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 7,
			instruction: 'push',
			arguments: [{ type: 'identifier', value: 'audioSamples', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const mainModuleEndLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 8,
			instruction: 'moduleEnd',
			arguments: [],
		} as const;
		const audioModuleLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 10,
			instruction: 'module',
			arguments: [{ type: 'identifier', value: 'audio', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const audioSamplesDeclarationLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 12,
			instruction: 'int16u[]',
			arguments: [
				{ type: 'identifier', value: 'samples', referenceKind: 'plain', scope: 'local' },
				{ type: 'literal', value: 6, isInteger: true },
			],
		} as const;
		const audioModuleEndLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 13,
			instruction: 'moduleEnd',
			arguments: [],
		} as const;
		const constantsLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'constants',
			arguments: [{ type: 'identifier', value: 'layout', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const audioCountConstantLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'const',
			arguments: [
				{ type: 'identifier', value: 'int', referenceKind: 'plain', scope: 'local' },
				{ type: 'identifier', value: 'AUDIO_SAMPLE_COUNT', referenceKind: 'plain', scope: 'local' },
				{
					type: 'identifier',
					value: 'count(audio:samples)',
					referenceKind: 'intermodular-element-count',
					scope: 'intermodule',
					targetModuleId: 'audio',
					targetMemoryId: 'samples',
				},
			],
		} as const;
		const constantsEndLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 3,
			instruction: 'constantsEnd',
			arguments: [],
		} as const;
		const functionLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 1,
			instruction: 'function',
			arguments: [{ type: 'identifier', value: 'readPointer', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const pointerParamLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 2,
			instruction: 'param',
			arguments: [
				{ type: 'identifier', value: 'float*', referenceKind: 'plain', scope: 'local' },
				{ type: 'identifier', value: 'sourcePtr', referenceKind: 'plain', scope: 'local' },
			],
		} as const;
		const pointeeSizeLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 3,
			instruction: 'push',
			arguments: [
				{
					type: 'identifier',
					value: 'sizeof(*sourcePtr)',
					referenceKind: 'pointee-element-word-size',
					scope: 'local',
					targetMemoryId: 'sourcePtr',
					isPointee: true,
				},
			],
		} as const;
		const functionEndLine = {
			diagnosticSource: { kind: 'document' },
			lineNumber: 4,
			instruction: 'functionEnd',
			arguments: [{ type: 'identifier', value: 'int', referenceKind: 'plain', scope: 'local' }],
		} as const;
		const signature: FunctionSignature = {
			parameters: [{ name: 'sourcePtr', type: 'float*' }],
			returns: ['int'],
		};
		const samplesMemory = {
			source: samplesDeclarationLine,
			numberOfElements: 4,
			elementWordSize: 4,
			byteAddress: 4,
			elementByteLength: 16,
			allocationUnitCount: 4,
			allocatedByteLength: 16,
			allocationUnitAddress: 1,
			endByteAddress: 20,
			lineNumber: 2,
			isInteger: false,
			id: 0,
			name: 'samples',
			pointerDepth: 0,
			type: 'float',
			isUnsigned: false,
		} as const;
		const ptrMemory = {
			source: pointerDeclarationLine,
			numberOfElements: 1,
			elementWordSize: 4,
			byteAddress: 20,
			elementByteLength: 4,
			allocationUnitCount: 1,
			allocatedByteLength: 4,
			allocationUnitAddress: 5,
			endByteAddress: 24,
			lineNumber: 3,
			isInteger: true,
			id: 1,
			name: 'ptr',
			pointerDepth: 1,
			pointeeBaseType: 'float',
			type: 'float*',
			isUnsigned: false,
		} as const;
		const audioSamplesMemory = {
			source: audioSamplesDeclarationLine,
			numberOfElements: 6,
			elementWordSize: 2,
			byteAddress: 4,
			elementByteLength: 12,
			allocationUnitCount: 3,
			allocatedByteLength: 12,
			allocationUnitAddress: 1,
			endByteAddress: 16,
			lineNumber: 12,
			isInteger: true,
			id: 0,
			name: 'samples',
			pointerDepth: 0,
			type: 'int16u',
			isUnsigned: true,
		} as const;
		const ast = {
			modules: [
				{
					type: 'module',
					id: 'main',
					moduleLine: mainModuleLine,
					lines: [
						mainModuleLine,
						samplesDeclarationLine,
						pointerDeclarationLine,
						localAddressExpressionLine,
						pointeeCountLine,
						audioReferenceLine,
						audioAddressLine,
						mainModuleEndLine,
					],
				},
				{
					type: 'module',
					id: 'audio',
					moduleLine: audioModuleLine,
					lines: [audioModuleLine, audioSamplesDeclarationLine, audioModuleEndLine],
				},
			],
			constants: [
				{
					type: 'constants',
					id: 'layout',
					constantsLine,
					lines: [constantsLine, audioCountConstantLine, constantsEndLine],
				},
			],
		} as const;
		const registeredFunctions = [
			{
				ast: {
					type: 'function',
					name: 'readPointer',
					signature,
					functionLine,
					functionEndLine,
					lines: [functionLine, pointerParamLine, pointeeSizeLine, functionEndLine],
				},
				metadata: { id: createFunctionId('readPointer', ['float*']), name: 'readPointer', signature },
			},
		] as const;
		const memoryPlan = {
			modules: {
				main: {
					id: 'main',
					lineNumber: 1,
					byteAddress: 4,
					allocationUnitCount: 5,
					allocatedByteLength: 20,
					memory: {
						samples: samplesMemory,
						ptr: ptrMemory,
					},
					declarations: [samplesMemory, ptrMemory],
				},
				audio: {
					id: 'audio',
					lineNumber: 10,
					byteAddress: 4,
					allocationUnitCount: 3,
					allocatedByteLength: 12,
					memory: {
						samples: audioSamplesMemory,
					},
					declarations: [audioSamplesMemory],
				},
			},
			moduleList: [
				{
					id: 'main',
					lineNumber: 1,
					byteAddress: 4,
					allocationUnitCount: 5,
					allocatedByteLength: 20,
					memory: {
						samples: samplesMemory,
						ptr: ptrMemory,
					},
					declarations: [samplesMemory, ptrMemory],
				},
				{
					id: 'audio',
					lineNumber: 10,
					byteAddress: 4,
					allocationUnitCount: 3,
					allocatedByteLength: 12,
					memory: {
						samples: audioSamplesMemory,
					},
					declarations: [audioSamplesMemory],
				},
			],
		} as const;
		const constantReferences = {
			modules: [
				{
					lineFacts: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined],
				},
				{
					lineFacts: [undefined, undefined, undefined, undefined],
				},
			],
			constants: [
				{
					lineFacts: [undefined, undefined, undefined],
				},
			],
			functions: [
				{
					lineFacts: [undefined, undefined, undefined, undefined],
				},
			],
		} as const;

		expect(
			resolveMemoryReferences({
				ast,
				registeredFunctions,
				memoryPlan,
				memoryAliases: new Map(),
				projectMemoryInitializerScopes: [],
				constantReferences,
			} satisfies MemoryReferenceResolverIntegrationInput)
		).toMatchSnapshot();
		expect(ptrMemory.source.arguments[1]).toMatchObject({ type: 'identifier', value: '&samples' });
	});
});
