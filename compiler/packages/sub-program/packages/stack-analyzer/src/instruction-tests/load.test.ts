import type { MemoryAddressRange, StackItem } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import createStackAnalyzerTestContext from '../../tests/testUtils';
import { analyzeInstruction } from '../analyzeInstruction';

const load = { diagnosticSource: { kind: 'document' }, instruction: 'load', lineNumber: 2, arguments: [] } as const;
const tableRange: MemoryAddressRange = {
	source: 'memory-start',
	byteAddress: 32,
	safeByteLength: 16,
	memoryId: 0,
};

describe('load stack analysis', () => {
	it.each([
		{ baseType: 'int', pointerDepth: 2 },
		{ baseType: 'int8', pointerDepth: 2 },
		{ baseType: 'int8u', pointerDepth: 2 },
		{ baseType: 'int16', pointerDepth: 2 },
		{ baseType: 'int16u', pointerDepth: 2 },
		{ baseType: 'float', pointerDepth: 2 },
		{ baseType: 'float64', pointerDepth: 2 },
		{ baseType: 'int', pointerDepth: 3 },
	] as const)('loads the pointer from $baseType at pointer depth $pointerDepth', pointsTo => {
		const slot: StackItem = {
			kind: 'address',
			valueType: 'int',
			knownValue: tableRange.byteAddress,
			isNonZero: true,
			address: { safeRange: tableRange, clampRange: tableRange, safeAccessByteWidth: 4 },
			pointsTo,
		};
		const context = createStackAnalyzerTestContext({ stack: [slot] });

		const { stackAnalysis } = analyzeInstruction(load, context, true);

		expect(stackAnalysis.consumedOperands).toEqual([slot]);
		expect(stackAnalysis.producedStackItems).toEqual(context.stack);
		expect(context.stack).toEqual([
			{
				kind: 'address',
				valueType: 'int',
				address: {},
				isNonZero: false,
				pointsTo: { baseType: pointsTo.baseType, pointerDepth: pointsTo.pointerDepth - 1 },
			},
		]);
	});

	it('preserves the type of a pointer loaded from a dynamically indexed table', () => {
		const table: StackItem = {
			kind: 'address',
			valueType: 'int',
			address: { safeRange: tableRange },
			pointsTo: { baseType: 'int', pointerDepth: 3 },
		};
		const offset: StackItem = { kind: 'value', valueType: 'int' };
		const context = createStackAnalyzerTestContext({ stack: [table, offset] });

		analyzeInstruction(
			{ diagnosticSource: { kind: 'document' }, instruction: 'add', lineNumber: 1, arguments: [] },
			context,
			true
		);
		analyzeInstruction(load, context, true);

		expect(context.stack).toEqual([
			{
				kind: 'address',
				valueType: 'int',
				address: {},
				isNonZero: false,
				pointsTo: { baseType: 'int', pointerDepth: 2 },
			},
		]);
	});

	it.each<{ label: string; operand: StackItem }>([
		{
			label: 'a scalar address',
			operand: {
				kind: 'address',
				valueType: 'int',
				address: {},
				pointsTo: { baseType: 'int', pointerDepth: 1 },
			},
		},
		{ label: 'an address without pointee metadata', operand: { kind: 'address', valueType: 'int', address: {} } },
		{ label: 'an integer address', operand: { kind: 'value', valueType: 'int', knownValue: 32, isNonZero: true } },
	])('returns an integer when loading from $label', ({ operand }) => {
		const context = createStackAnalyzerTestContext({ stack: [operand] });

		analyzeInstruction(load, context, true);

		expect(context.stack).toEqual([{ kind: 'value', valueType: 'int', isNonZero: false }]);
	});
});
