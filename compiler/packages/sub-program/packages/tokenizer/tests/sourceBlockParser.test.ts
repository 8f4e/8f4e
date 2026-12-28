import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	parseSourceBlock,
	type SourceBlockParseResult,
	type SourceBlockParser,
	SyntaxErrorCode,
	type SyntaxErrorLine,
	type SyntaxResult,
} from '../src';

describe('parseSourceBlock', () => {
	it('parses readonly source into fresh, owner-neutral syntax', () => {
		const code = Object.freeze(['module example', 'push 1', 'moduleEnd']);
		const first = parseSourceBlock(code);
		const second = parseSourceBlock(code);

		expect(first.ok).toBe(true);
		if (!first.ok || !second.ok) throw new Error('Expected valid source');
		expect(first.value).toEqual(second.value);
		expect(first.value).not.toBe(second.value);
		for (const line of first.value.lines) expect(line.diagnosticSource).toEqual({ kind: 'document' });
	});
	it('reads changed source without affecting earlier syntax', () => {
		const code = ['function example', 'push 1', 'functionEnd int'];
		const first = parseSourceBlock(code);
		code[1] = 'push 2';
		const second = parseSourceBlock(code);

		if (!first.ok || !second.ok) throw new Error('Expected valid source');
		expect(first.value.lines[1].arguments[0]).toMatchObject({ value: 1 });
		expect(second.value.lines[1].arguments[0]).toMatchObject({ value: 2 });
	});

	it('returns source-relative failure data for invalid syntax', () => {
		expect(parseSourceBlock(['constants settings', 'push 1', 'constantsEnd'])).toMatchObject({
			ok: false,
			issue: {
				code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK,
				line: { lineNumber: 1, instruction: 'push' },
			},
		});
	});

	it.each([
		{
			name: 'empty source',
			code: [],
			errorCode: SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			lineNumber: 0,
		},
		{
			name: 'malformed instruction',
			code: ['module example', 'push', 'moduleEnd'],
			errorCode: SyntaxErrorCode.MISSING_ARGUMENT,
			lineNumber: 1,
		},
		{
			name: 'malformed token',
			code: ['module example', 'push "unterminated', 'moduleEnd'],
			errorCode: SyntaxErrorCode.INVALID_STRING_LITERAL,
			lineNumber: 1,
		},
		{
			name: 'malformed continuation',
			code: ['module example', 'push', '-', 'moduleEnd'],
			errorCode: SyntaxErrorCode.MISSING_ARGUMENT,
			lineNumber: 2,
		},
		{
			name: 'malformed continuation token',
			code: ['module example', 'push', '- "unterminated', 'moduleEnd'],
			errorCode: SyntaxErrorCode.INVALID_STRING_LITERAL,
			lineNumber: 2,
		},
		{
			name: 'unclosed block',
			code: ['module example', 'push 1'],
			errorCode: SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			lineNumber: 0,
		},
	])('locates failures for $name', ({ code, errorCode, lineNumber }) => {
		const result = parseSourceBlock(code);
		if (result.ok) throw new Error('Expected invalid source');
		expect(result.issue.code).toBe(errorCode);
		expect(result.issue.line.lineNumber).toBe(lineNumber);
	});

	describe.each(['count', 'sizeof', 'max', 'min'])('%s metadata queries', query => {
		it.each([`${query}()`, `${query}(*)`, `2*${query}()`, `2*${query}(*)`])(
			'locates the missing target in %s',
			source => {
				expect(parseSourceBlock(['module example', `push ${source}`, 'moduleEnd'])).toMatchObject({
					ok: false,
					issue: { code: SyntaxErrorCode.INVALID_IDENTIFIER, line: { lineNumber: 1, instruction: 'push' } },
				});
			}
		);
	});

	it('requires a located failure for complete source parsers but not individual syntax helpers', () => {
		type BlockFailure = Extract<SourceBlockParseResult, { ok: false }>;
		type HelperFailure = Extract<SyntaxResult<string>, { ok: false }>;
		expectTypeOf<ReturnType<typeof parseSourceBlock>>().toEqualTypeOf<SourceBlockParseResult>();
		expectTypeOf<ReturnType<SourceBlockParser>>().toEqualTypeOf<SourceBlockParseResult>();
		expectTypeOf<BlockFailure['issue']['line']>().toEqualTypeOf<SyntaxErrorLine>();
		expectTypeOf<HelperFailure['issue']['line']>().toEqualTypeOf<SyntaxErrorLine | undefined>();
	});
});
