import type { StackItem } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

const address: StackItem = {
	kind: 'address',
	valueType: 'int',
	knownValue: 64,
	isNonZero: true,
	pointsTo: { baseType: 'float64', pointerDepth: 2 },
	address: {
		clampRange: { source: 'memory-start', byteAddress: 64, safeByteLength: 64, memoryId: 0 },
		safeAccessByteWidth: 8,
	},
};
const number: StackItem = { kind: 'value', valueType: 'float64', knownValue: 1.25, isNonZero: true };

describe('structural stack metadata', () => {
	it.each([
		{ instruction: 'dup', operands: [address], order: [0, 0] },
		{ instruction: 'swap', operands: [number, address], order: [1, 0] },
		{ instruction: 'over', operands: [address, number], order: [0, 1, 0] },
	] as const)('reuses immutable value and pointer facts through $instruction', ({ instruction, operands, order }) => {
		const context = createStackAnalyzerTestContext();
		const previous: StackItem = { kind: 'value', valueType: 'int', knownValue: 0, isNonZero: false };
		context.stack.push(previous, ...operands);
		const facts = analyzeInstruction(
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction, arguments: [] },
			context
		);
		const produced = order.map(index => operands[index]);
		expect(facts.stackAnalysis.consumedOperands).toEqual(operands);
		expect(facts.stackAnalysis.producedStackItems).toEqual(produced);
		expect(facts.stackAnalysis.stackBefore).toEqual([previous, ...operands]);
		expect(context.stack).toEqual([previous, ...produced]);
		for (const [index, operand] of produced.entries()) {
			expect(facts.stackAnalysis.producedStackItems[index]).toBe(operand);
			expect(context.stack[index + 1]).toBe(operand);
		}
	});
});
