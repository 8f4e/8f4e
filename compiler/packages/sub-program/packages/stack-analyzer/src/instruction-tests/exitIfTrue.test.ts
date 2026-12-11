import type { CompilerASTLine } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

describe('exitIfTrue stack analysis', () => {
	it('emits a conditional early module exit and preserves the fallthrough stack', () => {
		const context = createStackAnalyzerTestContext();
		const fallthrough = { kind: 'value', valueType: 'float', isNonZero: false } as const;
		context.stack.push(fallthrough);
		context.stack.push({ kind: 'value', valueType: 'int', isNonZero: false });

		const { stackAnalysis } = analyzeInstruction(
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'exitIfTrue',
				arguments: [],
			} as CompilerASTLine,
			context,
			true
		);

		expect(context.stack).toEqual([fallthrough]);
		context.stack.pop();
		expect(stackAnalysis.stackBefore).toHaveLength(2);
		expect(stackAnalysis.stackAfter).toEqual([fallthrough]);
		expect(stackAnalysis.droppedStackItems?.[0]).toBe(fallthrough);
	});
});
