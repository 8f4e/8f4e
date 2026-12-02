import { ArgumentType } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { parseSourceBlock, SyntaxErrorCode } from '../src';
import { parseValidSourceBlock } from './helpers';

describe('native assertion syntax', () => {
	it.each([
		{ start: 'module example', end: 'moduleEnd' },
		{ start: 'function example', end: 'functionEnd' },
	])('parses assertion instructions inside $start', ({ start, end }) => {
		const ast = parseValidSourceBlock([start, 'assert', 'assertEqual 3', end]);
		expect(ast.lines.slice(1, 3)).toEqual([
			{ diagnosticSource: { kind: 'document' }, instruction: 'assert', arguments: [], lineNumber: 1 },
			{
				diagnosticSource: { kind: 'document' },
				instruction: 'assertEqual',
				arguments: [{ type: ArgumentType.LITERAL, value: 3, isInteger: true }],
				lineNumber: 2,
			},
		]);
	});

	it('rejects source arguments to assert', () => {
		expect(parseSourceBlock(['module example', 'assert 1', 'moduleEnd'])).toMatchObject({ ok: false });
	});

	it.each([
		{ instruction: 'assertEqual', code: SyntaxErrorCode.MISSING_ARGUMENT },
		{ instruction: 'assertEqual 1 2', code: SyntaxErrorCode.INVALID_ARGUMENT },
		{ instruction: 'assertEqual "AB"', code: SyntaxErrorCode.INVALID_ARGUMENT },
	])('rejects invalid equality syntax: $instruction', ({ instruction, code }) => {
		expect(parseSourceBlock(['module example', instruction, 'moduleEnd'])).toMatchObject({
			ok: false,
			issue: { code: code },
		});
	});

	it.each(['assert', 'assertEqual 1'])('rejects %s inside constants', instruction => {
		expect(parseSourceBlock(['constants example', instruction, 'constantsEnd'])).toMatchObject({
			ok: false,
			issue: { code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK },
		});
	});
});
