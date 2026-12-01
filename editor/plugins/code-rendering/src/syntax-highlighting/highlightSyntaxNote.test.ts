import { describe, expect, it } from 'vitest';
import { directiveLinesFor, syntaxFonts } from './__tests__/testUtils';
import highlightSyntaxNote from './highlightSyntaxNote';

const highlight = (code: string[]) => highlightSyntaxNote(code, directiveLinesFor(code), syntaxFonts);

describe('highlightSyntaxNote', () => {
	it('renders note bodies as comments while keeping delimiters as instructions', () => {
		const result = highlight(['note', 'todo', '; @pos 10 20', 'noteEnd']);

		expect(result[0][0]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][0]).toBe('comment');
		expect(result[2][2]).toBe('code');
		expect(result[2][3]).toBe('comment');
		expect(result[3][0]).toBe('instruction');
	});

	it('preserves indentation while coloring note delimiters', () => {
		const result = highlight(['  note', '\tindented body', '  noteEnd']);

		expect(result[0][2]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][2]).toBe('instruction');
	});

	it('highlights an actual note directive after a quoted example', () => {
		const line = 'Example: "; @pos 10 20" ; @favorite';
		const [, colors] = highlight(['note', line, 'noteEnd']);

		expect(colors[0]).toBe('comment');
		expect(colors[line.indexOf('@pos')]).toBeUndefined();
		expect(colors[line.indexOf('@favorite')]).toBe('code');
		expect(colors[line.indexOf('@favorite') + 1]).toBe('comment');
	});

	it.each(['note named', '  note named', '\tnote named'])('colors the keyword and label separately in %s', opener => {
		const start = opener.indexOf('note');
		const result = highlight([opener, 'note inside the body', 'noteEnd']);
		expect(result[0][start]).toBe('instruction');
		expect(result[0][start + 4]).toBe('code');
		expect(result[1][0]).toBe('comment');
	});
});
