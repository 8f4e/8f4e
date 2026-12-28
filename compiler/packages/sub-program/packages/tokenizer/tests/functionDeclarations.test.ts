import { describe, expect, it } from 'vitest';
import { parseSourceBlock, SyntaxErrorCode } from '../src';
import { parseValidSourceBlock } from './helpers';

describe('function declaration syntax', () => {
	it.each([
		{
			name: 'param after a local declaration',
			body: 'local int temporary',
			parameter: 'param int value',
			instruction: 'param',
		},
		{
			name: 'param after a fixed reference declaration',
			body: 'int& input &source:value',
			parameter: 'param int value',
			instruction: 'param',
		},
		{
			name: 'param after an executable instruction',
			body: 'push 1',
			parameter: 'param int value',
			instruction: 'param',
		},
		{
			name: 'param inside a nested block',
			body: 'block',
			parameter: 'param int value',
			instruction: 'param',
		},
	])('rejects $name', ({ body, parameter, instruction }) => {
		expect(parseSourceBlock(['function example', body, parameter, 'functionEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.PARAM_AFTER_FUNCTION_BODY, line: { instruction: instruction, lineNumber: 2 } },
		});
	});

	it.each([
		{ first: '#export', second: '#export' },
		{ first: '#export first', second: '#export second' },
		{ first: '#export same', second: '#export same' },
	])('rejects $first followed by $second', ({ first, second }) => {
		expect(parseSourceBlock(['function example', first, second, 'functionEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.DUPLICATE_FUNCTION_EXPORT, line: { instruction: '#export', lineNumber: 2 } },
		});
	});

	it.each([
		{ first: '#import first', second: '#import second' },
		{ first: '#import "host.read"', second: '#import "host.read"' },
	])('rejects $first followed by $second', ({ first, second }) => {
		expect(parseSourceBlock(['function example', first, second, 'functionEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.DUPLICATE_FUNCTION_IMPORT, line: { instruction: '#import', lineNumber: 2 } },
		});
	});

	it.each([
		{ first: '#import read', second: '#export read', instruction: '#export' },
		{ first: '#export read', second: '#import read', instruction: '#import' },
	])('rejects $first followed by $second', ({ first, second, instruction }) => {
		expect(parseSourceBlock(['function example', first, second, 'functionEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.IMPORT_EXPORT_CONFLICT, line: { instruction: instruction, lineNumber: 2 } },
		});
	});

	it.each([
		{ body: ['push 1'], instruction: 'push' },
		{ body: ['load'], instruction: 'load' },
		{ body: ['call missing'], instruction: 'call' },
		{ body: ['local int temporary'], instruction: 'local' },
		{ body: ['int& input &source:value'], instruction: 'int&' },
		{ body: ['loop', 'loopEnd'], instruction: 'loop' },
	])('rejects $instruction in an imported function', ({ body, instruction }) => {
		expect(parseSourceBlock(['function example', '#import read', ...body, 'functionEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.IMPORTED_FUNCTION_BODY, line: { instruction: instruction, lineNumber: 2 } },
		});
	});

	it('parses a function reference declaration without resolving its target', () => {
		const ast = parseValidSourceBlock(['function read', 'int& input &source:value', 'push *input', 'functionEnd int']);
		expect(ast.lines.find(line => line.instruction === 'int&')).toMatchObject({
			arguments: [{ value: 'input' }, { value: '&source:value', targetModuleId: 'source', targetMemoryId: 'value' }],
		});
	});

	it('preserves export metadata with parameters before locals and executable instructions', () => {
		const ast = parseValidSourceBlock([
			'function increment',
			'#export addOne',
			'param int value',
			'local int temporary',
			'push value',
			'push 1',
			'add',
			'functionEnd int',
		]);
		expect(ast).toMatchObject({
			type: 'function',
			name: 'increment',
			exportLine: { instruction: '#export', arguments: [{ value: 'addOne' }] },
			functionEndLine: { instruction: 'functionEnd', arguments: [{ value: 'int' }] },
		});
	});

	it('accepts an imported signature with prologue directives and pointer parameters', () => {
		const ast = parseValidSourceBlock([
			'function read',
			'#import "host.read"',
			'#impure',
			'#loopCap 4',
			'param int address',
			'param int* state',
			'functionEnd int',
		]);
		expect(ast).toMatchObject({
			type: 'function',
			importLine: { instruction: '#import', arguments: [{ value: 'host.read' }] },
			functionEndLine: { instruction: 'functionEnd', arguments: [{ value: 'int' }] },
			signature: {
				parameters: [
					{ name: 'address', type: 'int' },
					{ name: 'state', type: 'int*' },
				],
				returns: ['int'],
			},
		});
		expect(ast.lines.find(line => line.instruction === 'param' && line.arguments[1].value === 'state')).toMatchObject({
			arguments: [{ value: 'int*' }, { value: 'state' }],
		});
	});

	it('accepts parameters after constant declarations that do not start the function body', () => {
		expect(
			parseSourceBlock(['function example', 'const VALUE 1', 'param int value', 'push value', 'functionEnd int'])
		).toMatchObject({ ok: true });
	});

	it.each(['#export', '#import read'])(
		'keeps both prologues open across comments and blank lines after %s',
		directive => {
			expect(
				parseSourceBlock([
					'function example',
					'; directives',
					'',
					directive,
					'',
					'; still directives',
					'#loopCap 4',
					'',
					'; parameters',
					'param int first',
					'',
					'; still parameters',
					'param int second',
					'functionEnd',
				])
			).toMatchObject({
				ok: true,
				value: { signature: { parameters: [{ name: 'first' }, { name: 'second' }] } },
			});
		}
	);

	it.each([
		{ previous: 'param int value', directive: '#export' },
		{ previous: 'param int value', directive: '#import read' },
		{ previous: 'const VALUE 1', directive: '#impure' },
		{ previous: 'local int temporary', directive: '#export' },
		{ previous: 'push 1', directive: '#loopCap 4' },
	])('rejects $directive after $previous despite intervening comments and blank lines', ({ previous, directive }) => {
		expect(
			parseSourceBlock(['function example', '#impure', previous, '', '; comment', directive, 'functionEnd'])
		).toMatchObject({
			ok: false,
			issue: {
				code: SyntaxErrorCode.COMPILER_DIRECTIVE_MUST_BE_PROLOGUE,
				line: { instruction: directive.split(' ')[0], lineNumber: 5 },
			},
		});
	});

	it.each(['local int temporary', 'push 1'])(
		'rejects a parameter after %s despite intervening comments and blank lines',
		body => {
			expect(
				parseSourceBlock(['function example', '#export', body, '', '; comment', 'param int value', 'functionEnd'])
			).toMatchObject({
				ok: false,
				issue: { code: SyntaxErrorCode.PARAM_AFTER_FUNCTION_BODY, line: { instruction: 'param', lineNumber: 5 } },
			});
		}
	);

	it.each([
		{ name: 'an early directive', body: ['#export'] },
		{ name: 'a late directive', body: ['push 1', '#export'] },
		{ name: 'an early parameter', body: ['param int value'] },
		{ name: 'a late parameter', body: ['push 1', 'param int value'] },
	])('reports $name in a module that does not support it', ({ body }) => {
		expect(parseSourceBlock(['module example', ...body, 'moduleEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK, line: { lineNumber: body.length } },
		});
	});

	it.each(['#loopCap 4', '#skipExecution'])('rejects a late %s in a module that supports it', directive => {
		expect(parseSourceBlock(['module example', 'push 1', directive, 'moduleEnd'])).toMatchObject({
			ok: false,
			issue: {
				code: SyntaxErrorCode.COMPILER_DIRECTIVE_MUST_BE_PROLOGUE,
				line: { instruction: directive.split(' ')[0], lineNumber: 2 },
			},
		});
	});

	it('leaves export-name uniqueness between functions to namespace validation', () => {
		const first = parseValidSourceBlock(['function first', '#export shared', 'functionEnd']);
		const second = parseValidSourceBlock(['function second', '#export shared', 'functionEnd']);
		expect(first).toMatchObject({ name: 'first', exportLine: { arguments: [{ value: 'shared' }] } });
		expect(second).toMatchObject({ name: 'second', exportLine: { arguments: [{ value: 'shared' }] } });
	});
});
