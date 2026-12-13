import {
	type CompiledFunction,
	type ComposedFunctionAST,
	createFunctionId,
	ROOT_PROJECT_GROUP_PATH,
} from '@8f4e/language-spec';
import { describe, expect, it, vi } from 'vitest';
import { createMockCodeBlock, createMockState } from '../__tests__/helpers/mockEditorState';
import { getCompiledFunctionForCodeBlock, getCompiledFunctionsByBlockId } from './getCompiledFunctionForCodeBlock';

function createTestCompiledFunction(name: string, projectBlockId: number): CompiledFunction {
	const paramType = 'int*';
	const functionId = createFunctionId(name, [paramType]);
	return {
		id: functionId,
		name,
		referenceSlots: {},
		signature: { parameters: [{ name: 'value', type: paramType }], returns: [] },
		stackAnalysis: [],
		ast: {
			type: 'function',
			name,
			projectBlockId,
			sourceIdentity: {
				projectGroupPath: ROOT_PROJECT_GROUP_PATH,
				codeBlockId: name,
			},
			functionLine: {
				diagnosticSource: { kind: 'document' },
				lineNumber: 0,
				instruction: 'function',
				arguments: [{ value: name }],
			},
			functionEndLine: {
				diagnosticSource: { kind: 'document' },
				lineNumber: 2,
				instruction: 'functionEnd',
				arguments: [],
			},
			signature: { parameters: [{ name: 'value', type: paramType }], returns: [] },
			lines: [],
		} as unknown as ComposedFunctionAST,
	};
}

describe('getCompiledFunctionForCodeBlock', () => {
	it('builds the projectBlockId index once per compiledFunctions object and avoids Object.values scans', () => {
		const fnA = createTestCompiledFunction('fnA', 10);
		const fnB = createTestCompiledFunction('fnB', 20);
		let propReads = 0;
		const compiledFunctions: NonNullable<
			ReturnType<typeof createMockState>['compiler']['result']['compiledFunctions']
		> = {};

		Object.defineProperty(compiledFunctions, fnA.id, {
			enumerable: true,
			get() {
				propReads += 1;
				return fnA;
			},
		});
		Object.defineProperty(compiledFunctions, fnB.id, {
			enumerable: true,
			get() {
				propReads += 1;
				return fnB;
			},
		});

		const state = createMockState({
			compiler: { result: { compiledFunctions } },
		});
		const blockA = createMockCodeBlock({ blockType: 'function', creationIndex: 10 });
		const blockB = createMockCodeBlock({ blockType: 'function', creationIndex: 20 });
		const missingBlock = createMockCodeBlock({ blockType: 'function', creationIndex: 99 });
		const valuesSpy = vi.spyOn(Object, 'values');

		try {
			expect(getCompiledFunctionForCodeBlock(blockA, state)).toBe(fnA);
			expect(getCompiledFunctionForCodeBlock(blockB, state)).toBe(fnB);
			expect(getCompiledFunctionForCodeBlock(missingBlock, state)).toBeUndefined();
			expect(getCompiledFunctionForCodeBlock(blockA, state)).toBe(fnA);

			expect(valuesSpy).not.toHaveBeenCalled();
			expect(propReads).toBe(2);
			expect(getCompiledFunctionsByBlockId(compiledFunctions)).toBe(getCompiledFunctionsByBlockId(compiledFunctions));
		} finally {
			valuesSpy.mockRestore();
		}
	});

	it('preserves first-match order when duplicate projectBlockId entries exist', () => {
		const first = createTestCompiledFunction('first', 7);
		const duplicate = createTestCompiledFunction('duplicate', 7);
		const state = createMockState({
			compiler: {
				result: {
					compiledFunctions: {
						[first.id]: first,
						[duplicate.id]: duplicate,
					},
				},
			},
		});
		const block = createMockCodeBlock({ blockType: 'function', creationIndex: 7 });

		expect(getCompiledFunctionForCodeBlock(block, state)).toBe(first);
	});
});
