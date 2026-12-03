import { describe, expect, it } from 'vitest';
import { removeDirective } from './removeDirective';
import { replaceDirectiveArguments } from './replaceDirectiveArguments';
import { upsertDirective } from './upsertDirective';

describe('editing trailing directives', () => {
	it('does not remove text that only looks like a directive inside a string', () => {
		const code = ['push "a; @hide label"'];
		expect(removeDirective(code, 'hide')).toEqual(code);
	});

	it('updates and removes real directives after a quoted semicolon', () => {
		const code = ['push "a;b"  ; @group audio'];
		expect(replaceDirectiveArguments(code, 0, ['mix'])).toEqual(['push "a;b"  ; @group mix']);
		expect(removeDirective(code, 'group')).toEqual(['push "a;b"']);
	});

	it('updates arguments while preserving the instruction and neighboring directives', () => {
		const code = ['  int gate 0  ; @group audio', '; @watch', '; @group audio'];
		expect(replaceDirectiveArguments(code, 0, ['audio', 'nonstick'])).toEqual([
			'  int gate 0  ; @group audio nonstick',
			'; @watch',
			'; @group audio',
		]);
	});

	it('updates and removes continued directives while preserving the instruction', () => {
		const code = ['  int gate 0  ; @group audio', '; - nonstick', '; - [long:1]', '; @watch', '; - extra'];
		expect(replaceDirectiveArguments(code, 0, ['mix', '[long:1]'])).toEqual([
			'  int gate 0  ; @group mix [long:1]',
			'; @watch',
			'; - extra',
		]);
		expect(removeDirective(code, 'group')).toEqual(['  int gate 0', '; @watch', '; - extra']);
	});

	it('upserts one canonical directive while preserving instructions containing previous occurrences', () => {
		const code = ['module test', 'int gate 0 ; @pos 1 2', '; @watch', '; @pos 3 4', 'moduleEnd'];
		expect(upsertDirective(code, 'pos', ['5', '6'])).toEqual([
			'module test',
			'; @pos 5 6',
			'int gate 0',
			'; @watch',
			'moduleEnd',
		]);
	});
});
