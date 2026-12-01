import { describe, expect, it } from 'vitest';
import { directiveLinesFor, syntaxFonts } from './__tests__/testUtils';
import highlightSyntax8f4e from './highlightSyntax8f4e';

const highlight = (code: string[]) => highlightSyntax8f4e(code, directiveLinesFor(code), syntaxFonts);

describe('highlightSyntax8f4e', () => {
	it('highlights instructions, binary literals, comments, and editor directives', () => {
		const line = 'push 0b10 ; @watch value';
		const [colors] = highlight([line]);

		expect(colors[0]).toBe('instruction');
		expect(colors[4]).toBe('code');
		expect(colors[5]).toBe('prefix');
		expect(colors[7]).toBe('one');
		expect(colors[8]).toBe('zero');
		expect(colors[10]).toBe('comment');
		expect(colors[12]).toBe('code');
		expect(colors[13]).toBe('comment');
	});

	it('does not highlight instructions or numbers inside comments', () => {
		const [colors] = highlight(['; push 0b10']);

		expect(colors[0]).toBe('comment');
		expect(colors.slice(1)).toEqual(new Array(colors.length - 1).fill(undefined));
	});

	it('ignores semicolons and directive markers in strings and highlights a real trailing directive', () => {
		const line = 'push "a; @label" ; @watch value';
		const [colors] = highlight([line]);

		expect(colors[line.indexOf(';')]).toBeUndefined();
		expect(colors[line.indexOf('@label')]).toBeUndefined();
		expect(colors[line.lastIndexOf(';')]).toBe('comment');
		expect(colors[line.indexOf('@watch')]).toBe('code');
		expect(colors[line.indexOf('@watch') + 1]).toBe('comment');
	});

	it('does not highlight directive markers in an unfinished string', () => {
		const line = 'push "a; @label';
		const [colors] = highlight([line]);

		expect(colors[line.indexOf(';')]).toBeUndefined();
		expect(colors[line.indexOf('@label')]).toBeUndefined();
	});

	it('highlights project group instructions', () => {
		const colors = highlight(['group audio', 'expose level &voice:level', 'groupEnd']);

		expect(colors.map(line => line[0])).toEqual(['instruction', 'instruction', 'instruction']);
	});
});
