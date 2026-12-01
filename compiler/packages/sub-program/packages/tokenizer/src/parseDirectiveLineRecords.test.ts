import { describe, expect, it } from 'vitest';
import { parseDirectiveLineRecords } from './parseDirectiveLineRecords';

describe('parseDirectiveLineRecords', () => {
	it.each([
		{ line: '; @pos 10 20', commentStart: 0, name: 'pos', args: ['10', '20'], isTrailing: false },
		{ line: '; @hide', commentStart: 0, name: 'hide', args: [], isTrailing: false },
		{ line: '   ; @group myGroup', commentStart: 3, name: 'group', args: ['myGroup'], isTrailing: false },
		{ line: 'int foo 1 ; @watch', commentStart: 10, name: 'watch', args: [], isTrailing: true },
		{ line: 'int foo 1 ; @watch value', commentStart: 10, name: 'watch', args: ['value'], isTrailing: true },
		{ line: 'module sample ; @hide', commentStart: 14, name: 'hide', args: [], isTrailing: true },
		{ line: 'push "a;b" ; @hide', commentStart: 11, name: 'hide', args: [], isTrailing: true },
		{ line: String.raw`push "a\"; b" ; @watch`, commentStart: 14, name: 'watch', args: [], isTrailing: true },
	])('parses a directive: $line', ({ line, commentStart, name, args, isTrailing }) => {
		expect(parseDirectiveLineRecords(line)).toEqual({ commentStart, records: [{ name, args, isTrailing }] });
	});

	it('parses multiple full-line directives from one comment line', () => {
		expect(parseDirectiveLineRecords('; @pos 1 2 @hide')).toEqual({
			commentStart: 0,
			records: [
				{ name: 'pos', args: ['1', '2'], isTrailing: false },
				{ name: 'hide', args: [], isTrailing: false },
			],
		});
	});

	it('parses multiple trailing directives from one inline comment', () => {
		expect(parseDirectiveLineRecords('int foo 1 ; @watch value @hide')).toEqual({
			commentStart: 10,
			records: [
				{ name: 'watch', args: ['value'], isTrailing: true },
				{ name: 'hide', args: [], isTrailing: true },
			],
		});
	});

	it.each([
		{ line: '', commentStart: -1 },
		{ line: 'push 1', commentStart: -1 },
		{ line: 'push "a; @hide label"', commentStart: -1 },
		{ line: 'push "unfinished; @hide', commentStart: -1 },
		{ line: '; this is a plain comment', commentStart: 0 },
		{ line: '; mention @hide in prose', commentStart: 0 },
		{ line: 'int foo 1 ; mention @hide in prose', commentStart: 10 },
		{ line: '; @hide, is not a whole directive token', commentStart: 0 },
		{ line: '; - @hide', commentStart: 0 },
		{ line: '; @doc Use @pos for placement.', commentStart: 0 },
		{ line: '; @param value A value marked @watch.', commentStart: 0 },
		{ line: '; @returns @hide', commentStart: 0 },
	])('does not mistake ordinary source or documentation for directives: $line', ({ line, commentStart }) => {
		expect(parseDirectiveLineRecords(line)).toEqual({ commentStart, records: [] });
	});
});
