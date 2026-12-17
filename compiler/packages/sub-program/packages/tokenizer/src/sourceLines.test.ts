import { describe, expect, it } from 'vitest';
import { foldArgumentContinuationLines, prepareSourceLines } from './sourceLines';
import { SyntaxErrorCode } from './syntax/syntaxError';

describe('foldArgumentContinuationLines', () => {
	it.each([{ code: [] }, { code: ['', ' ', '\t', '; comment', '  ; indented comment'] }])(
		'returns no logical lines for $code',
		({ code }) => {
			expect(foldArgumentContinuationLines(code)).toEqual([]);
		}
	);

	it('filters comments and blanks while preserving instruction text and physical line numbers', () => {
		const code = ['; heading', '', '\tmodule test', '  ; comment', '\t', ' int value 1 ; default', 'moduleEnd'];

		expect(foldArgumentContinuationLines(code)).toEqual([
			{ line: '\tmodule test', lineNumber: 2 },
			{ line: ' int value 1 ; default', lineNumber: 5 },
			{ line: 'moduleEnd', lineNumber: 6 },
		]);
	});

	it('folds continuations across comments and blanks without changing the source', () => {
		const code = ['; heading', 'int[]', '; name', ' - values', '', '\t- 2', '  ; defaults', '- -1', '- 2', 'push 3'];
		const original = [...code];
		Object.freeze(code);

		expect(foldArgumentContinuationLines(code)).toEqual([
			{ line: 'int[] values 2 -1 2', lineNumber: 1 },
			{ line: 'push 3', lineNumber: 9 },
		]);
		expect(code).toEqual(original);
	});

	it('maps continuation rows to their owners and skips incomplete rows independently', () => {
		const prepared = prepareSourceLines([
			'module audio',
			'push',
			'- 8 ; @stack',
			'float level 0.5',
			'-',
			'int[] samples ; @watch',
			'- 2 1 2',
			'moduleEnd',
		]);

		expect(prepared.lines).toEqual([
			{ line: 'module audio', lineNumber: 0 },
			{ line: 'push 8', lineNumber: 1 },
			{ line: 'float level 0.5', lineNumber: 3 },
			{ line: 'int[] samples 2 1 2', lineNumber: 5 },
			{ line: 'moduleEnd', lineNumber: 7 },
		]);
		expect(prepared.instructionLineBySourceLine).toEqual([0, 1, 1, 3, undefined, 5, 5, 7]);
	});

	it('retains physical token locations for folded continuations including markers', () => {
		const prepared = prepareSourceLines(['float value ; keep this note', '- &source:output ; @w', 'moduleEnd']);

		expect(prepared.tokenLocationsBySourceLine[0]).toEqual([
			{ text: 'float', row: 0, tokenIndex: 0, isContinuationMarker: false },
			{ text: 'value', row: 0, tokenIndex: 1, isContinuationMarker: false },
			{ text: '-', row: 1, tokenIndex: 0, isContinuationMarker: true },
			{ text: '&source:output', row: 1, tokenIndex: 1, isContinuationMarker: false },
		]);
		expect(prepared.tokenLocationsBySourceLine[1]).toBeUndefined();
		expect(prepared.tokenLocationsBySourceLine[2]).toEqual([
			{ text: 'moduleEnd', row: 2, tokenIndex: 0, isContinuationMarker: false },
		]);
	});

	it('keeps owner and continuation locations when a comment precedes several continuations', () => {
		const prepared = prepareSourceLines(['int[] values ; keep this note', '- &a:out ; @w', '- 2 3', 'moduleEnd']);

		expect(prepared.lines).toEqual([
			{ line: 'int[] values &a:out 2 3', lineNumber: 0 },
			{ line: 'moduleEnd', lineNumber: 3 },
		]);
		expect(prepared.tokenLocationsBySourceLine[0]).toEqual([
			{ text: 'int[]', row: 0, tokenIndex: 0, isContinuationMarker: false },
			{ text: 'values', row: 0, tokenIndex: 1, isContinuationMarker: false },
			{ text: '-', row: 1, tokenIndex: 0, isContinuationMarker: true },
			{ text: '&a:out', row: 1, tokenIndex: 1, isContinuationMarker: false },
			{ text: '-', row: 2, tokenIndex: 0, isContinuationMarker: true },
			{ text: '2', row: 2, tokenIndex: 1, isContinuationMarker: false },
			{ text: '3', row: 2, tokenIndex: 2, isContinuationMarker: false },
		]);
	});

	it('preserves quoted semicolons and removes inline comments from continuation arguments', () => {
		expect(foldArgumentContinuationLines(['push', ' - "hello; world" ; comment', 'drop'])).toEqual([
			{ line: 'push "hello; world"', lineNumber: 0 },
			{ line: 'drop', lineNumber: 2 },
		]);
	});

	it('folds argument groups across comments and blanks without changing source lines', () => {
		const code = [
			'; heading',
			'int[] values ; declaration comment',
			' - 4 1 -2 ; first group',
			'',
			'; between groups',
			'\t- 3 4',
			'push 5',
		];
		const original = [...code];
		Object.freeze(code);

		expect(foldArgumentContinuationLines(code)).toEqual([
			{ line: 'int[] values 4 1 -2 3 4', lineNumber: 1 },
			{ line: 'push 5', lineNumber: 6 },
		]);
		expect(code).toEqual(original);
	});

	it('preserves quoted strings, escaped quotes, and negative values in argument groups', () => {
		expect(
			foldArgumentContinuationLines([
				'call write ; instruction comment',
				'- "hello; world" -1 ; argument comment',
				'- "a \\"quoted\\" value" 2*4',
				'drop',
			])
		).toEqual([
			{ line: 'call write "hello; world" -1 "a \\"quoted\\" value" 2*4', lineNumber: 0 },
			{ line: 'drop', lineNumber: 3 },
		]);
	});

	it.each([
		{
			name: 'orphaned continuation',
			code: ['; heading', '', '  - 1'],
			codeNumber: SyntaxErrorCode.INVALID_ARGUMENT,
			message: 'Argument continuation has no instruction.',
			lineNumber: 2,
		},
		{
			name: 'bare continuation',
			code: ['push', '; comment', '', '-'],
			codeNumber: SyntaxErrorCode.MISSING_ARGUMENT,
			message: 'Missing argument for continuation.',
			lineNumber: 3,
		},
		{
			name: 'comment-only continuation',
			code: ['push', '; comment', '', '\t- ; no argument'],
			codeNumber: SyntaxErrorCode.MISSING_ARGUMENT,
			message: 'Missing argument for continuation.',
			lineNumber: 3,
		},
	])('preserves diagnostics and source for a $name', ({ code, codeNumber, message, lineNumber }) => {
		const original = [...code];
		Object.freeze(code);

		expect(() => foldArgumentContinuationLines(code)).toThrowError(
			expect.objectContaining({
				name: 'SyntaxIssue',
				code: codeNumber,
				message,
				line: { lineNumber, instruction: '-' },
			})
		);
		expect(code).toEqual(original);
	});
});
