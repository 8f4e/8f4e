import { describe, expect, it } from 'vitest';
import { removeDirective } from './removeDirective';
import { updateDirectiveArgs } from './updateDirectiveArgs';
import { upsertDirective } from './upsertDirective';

describe('editing trailing directives', () => {
	it('does not remove text that only looks like a directive inside a string', () => {
		const code = ['push "a; @disabled label"'];
		expect(removeDirective(code, 'disabled')).toEqual(code);
	});

	it('updates and removes real directives after a quoted semicolon', () => {
		const code = ['push "a;b"  ; @group audio @watch'];
		expect(updateDirectiveArgs(code, 'group', () => ['mix'])).toEqual(['push "a;b"  ; @group mix @watch']);
		expect(removeDirective(code, 'group')).toEqual(['push "a;b"  ; @watch']);
	});

	it('updates arguments while preserving the instruction and neighboring directives', () => {
		const code = ['  int gate 0  ; @group audio @watch', '; @group audio'];
		expect(updateDirectiveArgs(code, 'group', ([name]) => [name, 'nonstick'])).toEqual([
			'  int gate 0  ; @group audio nonstick @watch',
			'; @group audio nonstick',
		]);
	});

	it('upserts one canonical directive while preserving instructions containing previous occurrences', () => {
		const code = ['module test', 'int gate 0 ; @pos 1 2 @watch', '; @pos 3 4', 'moduleEnd'];
		expect(upsertDirective(code, 'pos', ['5', '6'])).toEqual([
			'module test',
			'; @pos 5 6',
			'int gate 0 ; @watch',
			'moduleEnd',
		]);
	});
});
