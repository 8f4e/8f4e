import { BlockType } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';

import createInstructionCompilerTestContext, {
	compileInstructionForTest,
	createStackFacts,
	identifier,
} from '../../tests/testUtils';
import mapEnd from './mapEnd';

describe('mapEnd instruction compiler', () => {
	it('uses only the input local and keeps the accumulated result on the operand stack without reordering the source rows', () => {
		const rows = [
			{ keyValue: 1, valueValue: 10, valueIsInteger: true, valueIsFloat64: false },
			{ keyValue: 2, valueValue: 20, valueIsInteger: true, valueIsFloat64: false },
			{ keyValue: 1, valueValue: 30, valueIsInteger: true, valueIsFloat64: false },
		];
		const originalRows = structuredClone(rows);
		const context = createInstructionCompilerTestContext({
			blockStack: [
				{ blockType: BlockType.MODULE, expectedResultTypes: [] },
				{
					blockType: BlockType.MAP,
					expectedResultTypes: [],
					mapState: {
						inputIsInteger: true,
						inputIsFloat64: false,
						rows,
						defaultSet: true,
						defaultValue: -7,
					},
				},
			],
		});
		compileInstructionForTest(
			mapEnd,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction: 'mapEnd', arguments: [identifier('int')] },
			context,
			createStackFacts({ map: { inputKind: 'int32', outputKind: 'int32' } })
		);

		expect(context.locals).toHaveLength(1);
		expect(rows).toEqual(originalRows);
		expect({ instructions: context.instructions, locals: context.locals }).toMatchSnapshot();
	});

	it('emits DROP + typed zero for zero rows', () => {
		const context = createInstructionCompilerTestContext({
			blockStack: [
				{
					blockType: BlockType.MODULE,
					expectedResultTypes: [],
				},
				{
					blockType: BlockType.MAP,
					expectedResultTypes: [],
					mapState: {
						inputIsInteger: true,
						inputIsFloat64: false,
						rows: [],
						defaultSet: false,
					},
				},
			],
		});

		compileInstructionForTest(
			mapEnd,
			{ diagnosticSource: { kind: 'document' }, lineNumber: 1, instruction: 'mapEnd', arguments: [identifier('int')] },
			context,
			createStackFacts({ map: { inputKind: 'int32', outputKind: 'int32' } })
		);

		expect({
			instructions: context.instructions,
			blockStack: context.blockStack,
		}).toMatchSnapshot();
	});

	it('emits f64.ne and select with only the input local for float64 keys and float32 defaults', () => {
		const context = createInstructionCompilerTestContext({
			blockStack: [
				{ blockType: BlockType.MODULE, expectedResultTypes: [] },
				{
					blockType: BlockType.MAP,
					expectedResultTypes: [],
					mapState: {
						inputIsInteger: false,
						inputIsFloat64: true,
						rows: [{ keyValue: 0, valueValue: 1.5, valueIsInteger: false, valueIsFloat64: false }],
						defaultSet: true,
						defaultValue: -0.5,
					},
				},
			],
		});

		compileInstructionForTest(
			mapEnd,
			{
				diagnosticSource: { kind: 'document' },
				lineNumber: 1,
				instruction: 'mapEnd',
				arguments: [identifier('float')],
			},
			context,
			createStackFacts({ map: { inputKind: 'float64', outputKind: 'float32' } })
		);

		expect(context.locals).toEqual([{ isInteger: false, isFloat64: true }]);
		// WASM_F64_NE = 0x62, WASM_SELECT = 0x1b
		expect(context.instructions).toContain(0x62);
		expect(context.instructions).toContain(0x1b);
	});
});
