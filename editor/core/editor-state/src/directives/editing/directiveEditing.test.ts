import { describe, expect, it } from 'vitest';

import { removeDirective, upsertDirective } from './index';
import { replaceDirectiveArguments } from './replaceDirectiveArguments';

describe('directiveEditing with directive-like arguments', () => {
	it('updates the complete argument list of the first directive', () => {
		const code = ['module test', '; @custom audio @testDirective', 'moduleEnd'];

		expect(replaceDirectiveArguments(code, 1, ['audio', 'mode'])).toEqual([
			'module test',
			'; @custom audio mode',
			'moduleEnd',
		]);
	});

	it('upsertDirective does not interpret a directive-like argument as a second directive', () => {
		const code = ['module test', '; @testDirective @pos 1 2', 'moduleEnd'];

		expect(upsertDirective(code, 'pos', ['3', '4'])).toEqual([
			'module test',
			'; @pos 3 4',
			'; @testDirective @pos 1 2',
			'moduleEnd',
		]);
	});
});

describe('editing continued directives', () => {
	it('updates only the directive at the requested source line', () => {
		const code = ['; @example first AA==', '; @example second', '; - AQ==', '; @example last Ag=='];
		expect(replaceDirectiveArguments(code, 1, ['second', '[long:0]'])).toEqual([
			'; @example first AA==',
			'; @example second [long:0]',
			'; @example last Ag==',
		]);
	});

	it('updates the complete argument list and preserves unrelated continuation lines', () => {
		const code = [
			'module test',
			'; @custom audio',
			'; - nonstick',
			'; - @literal',
			'; @other value',
			'; - retained',
			'moduleEnd',
		];
		expect(replaceDirectiveArguments(code, 1, ['mix', '[long:1]'])).toEqual([
			'module test',
			'; @custom mix [long:1]',
			'; @other value',
			'; - retained',
			'moduleEnd',
		]);
	});

	it('removes continuation lines without reattaching them to a preceding directive', () => {
		const code = [
			'; - orphan',
			'; @other value',
			'; - retained',
			'; @custom audio',
			'; -',
			'; - nonstick',
			'; @doc Description.',
			'; - Additional text.',
		];
		expect(removeDirective(code, 'custom')).toEqual([
			'; - orphan',
			'; @other value',
			'; - retained',
			'; @doc Description.',
			'; - Additional text.',
		]);
	});

	it('upserts a canonical directive without leaving old continuation lines', () => {
		const code = ['module test', '; @other value', '; @custom audio', '; - nonstick', 'moduleEnd'];
		expect(upsertDirective(code, 'custom', ['mix'])).toEqual([
			'module test',
			'; @custom mix',
			'; @other value',
			'moduleEnd',
		]);
	});
});

describe('upsertDirective without arguments', () => {
	it.each([
		{ code: [], expected: ['; @flag'] },
		{ code: ['module test'], expected: ['module test', '; @flag'] },
	])('supports short source arrays: $code', ({ code, expected }) => {
		expect(upsertDirective(code, 'flag')).toEqual(expected);
	});

	it('canonicalizes a flag while preserving neighboring directives and prose', () => {
		const code = [
			'module test',
			'; @group audio',
			'; a comment mentioning @flag',
			'; @flag',
			'; @watch',
			'output out 1',
			'; @flag',
			'moduleEnd',
		];
		const expected = [
			'module test',
			'; @flag',
			'; @group audio',
			'; a comment mentioning @flag',
			'; @watch',
			'output out 1',
			'moduleEnd',
		];
		expect(upsertDirective(code, 'flag')).toEqual(expected);
		expect(upsertDirective(expected, 'flag')).toEqual(expected);
	});
});
