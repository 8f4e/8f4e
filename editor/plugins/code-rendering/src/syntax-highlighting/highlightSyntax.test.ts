import { describe, expect, it } from 'vitest';
import { noDirectiveLine, syntaxFonts } from './__tests__/testUtils';
import highlightSyntax from './highlightSyntax';

describe('highlightSyntax', () => {
	it('treats typed note content as ordinary note text', () => {
		const code = ['note custom', 'uniform float value'];
		const result = highlightSyntax(code, 'note', [noDirectiveLine, noDirectiveLine], syntaxFonts);

		expect(result[1][0]).toBe('comment');
	});

	it('selects note highlighting for regular notes', () => {
		const code = ['note', 'uniform float value'];
		const result = highlightSyntax(code, 'note', [noDirectiveLine, noDirectiveLine], syntaxFonts);

		expect(result[1][0]).toBe('comment');
	});
});
