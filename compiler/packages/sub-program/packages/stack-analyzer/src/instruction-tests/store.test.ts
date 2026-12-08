import type { CompilerASTLine, StackItem } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

const store: CompilerASTLine = {
	diagnosticSource: { kind: 'document' },
	lineNumber: 1,
	instruction: 'store',
	arguments: [],
};

describe('store stack analysis', () => {
	it('consumes the address on top and the value beneath it', () => {
		const context = createStackAnalyzerTestContext();
		const value: StackItem = { kind: 'value', valueType: 'float64' };
		const address: StackItem = { kind: 'value', valueType: 'int' };
		context.stack.push(value, address);

		const facts = analyzeInstruction(store, context);

		expect(facts.stackAnalysis.consumedOperands).toEqual([value, address]);
		expect(context.stack).toHaveLength(0);
	});

	it('rejects a floating-point address', () => {
		const context = createStackAnalyzerTestContext();
		context.stack.push({ kind: 'value', valueType: 'int' }, { kind: 'value', valueType: 'float' });

		expect(() => analyzeInstruction(store, context)).toThrow('Type mismatch.');
	});
});
