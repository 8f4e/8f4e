import { describe, expect, it } from 'vitest';
import { syntaxFonts } from './__tests__/testUtils';
import highlightSyntaxNote from './highlightSyntaxNote';

describe('highlightSyntaxNote', () => {
	it('renders note bodies as comments while keeping delimiters as instructions', () => {
		const result = highlightSyntaxNote(['note', 'todo', '; @pos 10 20', 'noteEnd'], syntaxFonts);

		expect(result[0][0]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][0]).toBe('comment');
		expect(result[2][2]).toBe('code');
		expect(result[2][3]).toBe('comment');
		expect(result[3][0]).toBe('instruction');
	});

	it('preserves indentation while coloring note delimiters', () => {
		const result = highlightSyntaxNote(['  note', '\tindented body', '  noteEnd'], syntaxFonts);

		expect(result[0][2]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][2]).toBe('instruction');
	});

	it('does not highlight quoted directive examples as real note directives', () => {
		const line = 'Example: "; @pos 10 20"';
		const [, colors] = highlightSyntaxNote(['note', line, 'noteEnd'], syntaxFonts);

		expect(colors[0]).toBe('comment');
		expect(colors[line.indexOf('@pos')]).toBeUndefined();
	});

	it.each(['note named', '  note named', '\tnote named'])('colors the keyword and label separately in %s', opener => {
		const start = opener.indexOf('note');
		const result = highlightSyntaxNote([opener, 'note inside the body', 'noteEnd'], syntaxFonts);
		expect(result[0][start]).toBe('instruction');
		expect(result[0][start + 4]).toBe('code');
		expect(result[1][0]).toBe('comment');
	});
});
