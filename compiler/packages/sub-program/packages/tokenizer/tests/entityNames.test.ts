import { ArgumentType } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { parseLine, parseSourceBlock, SyntaxErrorCode } from '../src';

describe.each(['café', 'value🚀'])('non-ASCII entity name %s', name => {
	it.each([
		{ code: [`function ${name}`, '#export', 'push 7', 'functionEnd int'], lineNumber: 0, instruction: 'function' },
		{ code: ['function example', `#export ${name}`, 'functionEnd'], lineNumber: 1, instruction: '#export' },
		{ code: ['function example', `param int ${name}`, 'functionEnd'], lineNumber: 1, instruction: 'param' },
		{ code: ['function example', `local int ${name}`, 'functionEnd'], lineNumber: 1, instruction: 'local' },
		{ code: ['module example', `int ${name} 7`, 'moduleEnd'], lineNumber: 1, instruction: 'int' },
		{ code: ['module example', `int* ${name}`, 'moduleEnd'], lineNumber: 1, instruction: 'int*' },
		{ code: ['module example', `int[] ${name} 2`, 'moduleEnd'], lineNumber: 1, instruction: 'int[]' },
		{ code: [`constants ${name}`, 'const VALUE 7', 'constantsEnd'], lineNumber: 0, instruction: 'constants' },
		{
			code: ['constants example', `const ${name.toUpperCase()} 7`, 'constantsEnd'],
			lineNumber: 1,
			instruction: 'const',
		},
	])('rejects the $instruction declaration with its source line', ({ code, lineNumber, instruction }) => {
		expect(parseSourceBlock(code)).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INVALID_IDENTIFIER, line: { instruction: instruction, lineNumber: lineNumber } },
		});
	});

	it.each([
		name,
		`&${name}`,
		`*${name}`,
		`sizeof(${name})`,
		`count(*${name})`,
		`other:${name}`,
		`${name}:value`,
		`&${name}:`,
		`max(other:${name})`,
		`${name.toUpperCase()}*2`,
		`2/${name.toUpperCase()}`,
		`floor(sizeof(${name})/2)`,
	])('rejects the reference %s with its source line', reference => {
		expect(parseLine(`push ${reference}`, 9)).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INVALID_IDENTIFIER, line: { lineNumber: 9, instruction: 'push' } },
		});
	});
});

describe.each([
	{ name: 'voice.tick', code: ['function voice.tick', 'functionEnd'], lineNumber: 0, instruction: 'function' },
	{
		name: 'input.value',
		code: ['function example', 'param int input.value', 'functionEnd'],
		lineNumber: 1,
		instruction: 'param',
	},
	{
		name: 'saved.value',
		code: ['function example', 'local int saved.value', 'functionEnd'],
		lineNumber: 1,
		instruction: 'local',
	},
	{
		name: 'memory.value',
		code: ['module example', 'int memory.value 7', 'moduleEnd'],
		lineNumber: 1,
		instruction: 'int',
	},
	{
		name: 'pointer.value',
		code: ['module example', 'int* pointer.value', 'moduleEnd'],
		lineNumber: 1,
		instruction: 'int*',
	},
	{
		name: 'array.value',
		code: ['module example', 'int[] array.value 2', 'moduleEnd'],
		lineNumber: 1,
		instruction: 'int[]',
	},
	{
		name: 'VALUE.NAME',
		code: ['constants example', 'const VALUE.NAME 7', 'constantsEnd'],
		lineNumber: 1,
		instruction: 'const',
	},
	{
		name: 'config.value',
		code: ['constants config.value', 'const VALUE 7', 'constantsEnd'],
		lineNumber: 0,
		instruction: 'constants',
	},
	{
		name: 'result.value',
		code: ['function example', '#export result.value', 'functionEnd'],
		lineNumber: 1,
		instruction: '#export',
	},
	{
		name: 'slot.value',
		code: ['module example', 'int total', 'int& slot.value &total', 'moduleEnd'],
		lineNumber: 2,
		instruction: 'int&',
	},
])('dotted declared name $name', ({ code, lineNumber, instruction }) => {
	it('rejects the $instruction declaration with its source line', () => {
		expect(parseSourceBlock(code)).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INVALID_IDENTIFIER, line: { instruction: instruction, lineNumber: lineNumber } },
		});
	});
});

it('leaves dotted reference arguments unchanged', () => {
	expect(parseLine('push voice.tick', 0)).toMatchObject({ ok: true });
});

describe('ASCII entity names', () => {
	it.each([
		['function compute!$', '#export result!$', 'param int input!$', 'local int saved!$', 'functionEnd'],
		['module _example_1', 'int value!$ 7', 'int* pointer!$ &value!$', 'int[] samples!$ 2', 'moduleEnd'],
		['constants config!$', 'const VALUE!$_0 7', 'constantsEnd'],
	])('preserves existing naming conventions in %s', (...code) => {
		expect(parseSourceBlock(code)).toMatchObject({ ok: true });
	});

	it.each(['value!$', '&value!$', '*pointer!$', 'other:value!$', 'sizeof(value!$)', 'VALUE!$_0*2'])(
		'accepts the reference %s',
		reference => {
			expect(parseLine(`push ${reference}`, 0)).toMatchObject({ ok: true });
		}
	);

	it('keeps Unicode string literals separate from identifiers', () => {
		expect(parseLine('push "café 🚀"', 3)).toMatchObject({
			ok: true,
			value: { arguments: [{ type: ArgumentType.STRING_LITERAL, value: 'café 🚀' }] },
		});
	});

	it('preserves constant capitalization rules', () => {
		expect(parseSourceBlock(['constants config', 'const lowerCase 7', 'constantsEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INVALID_ARGUMENT },
		});
	});

	it.each([{ code: ['module example', 'int[] TABLE 2', 'moduleEnd'], instruction: 'int[]' }])(
		'rejects a constant-style name on the $instruction declaration line',
		({ code, instruction }) => {
			expect(parseSourceBlock(code)).toMatchObject({
				ok: false,
				issue: {
					code: SyntaxErrorCode.INVALID_IDENTIFIER,
					message: 'Array name "TABLE" uses a naming pattern reserved for constants.',
					line: { instruction: instruction, lineNumber: 1 },
				},
			});
		}
	);

	it('accepts constant-style identifiers in array length and initializer positions', () => {
		expect(parseSourceBlock(['module example', 'int[] table SIZE VALUE', 'moduleEnd'])).toMatchObject({ ok: true });
	});
});
