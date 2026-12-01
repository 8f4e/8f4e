import { describe, expect, it } from 'vitest';
import { noDirectiveLine, syntaxFonts } from './__tests__/testUtils';
import highlightSyntaxNote from './highlightSyntaxNote';

describe('highlightSyntaxNote', () => {
	it('renders note bodies as comments while keeping delimiters as instructions', () => {
		const result = highlightSyntaxNote(
			['note', 'todo', '; @pos 10 20', 'noteEnd'],
			[noDirectiveLine, noDirectiveLine, { commentStart: 0, directiveMarkerPositions: [2] }, noDirectiveLine],
			syntaxFonts
		);

		expect(result[0][0]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][0]).toBe('comment');
		expect(result[2][2]).toBe('code');
		expect(result[2][3]).toBe('comment');
		expect(result[3][0]).toBe('instruction');
	});

	it('preserves indentation while coloring note delimiters', () => {
		const result = highlightSyntaxNote(
			['  note', '\tindented body', '  noteEnd'],
			[noDirectiveLine, noDirectiveLine, noDirectiveLine],
			syntaxFonts
		);

		expect(result[0][2]).toBe('instruction');
		expect(result[1][0]).toBe('comment');
		expect(result[2][2]).toBe('instruction');
	});

	it('highlights only the supplied marker in note text', () => {
		const line = 'Example: "; @pos 10 20" ; @favorite';
		const [, colors] = highlightSyntaxNote(
			['note', line, 'noteEnd'],
			[noDirectiveLine, { commentStart: 24, directiveMarkerPositions: [26] }, noDirectiveLine],
			syntaxFonts
		);

		expect(colors[0]).toBe('comment');
		expect(colors[line.indexOf('@pos')]).toBeUndefined();
		expect(colors[line.indexOf('@favorite')]).toBe('code');
		expect(colors[line.indexOf('@favorite') + 1]).toBe('comment');
	});

	it.each(['note named', '  note named', '\tnote named'])('colors the keyword and label separately in %s', opener => {
		const start = opener.indexOf('note');
		const result = highlightSyntaxNote(
			[opener, 'note inside the body', 'noteEnd'],
			[noDirectiveLine, noDirectiveLine, noDirectiveLine],
			syntaxFonts
		);
		expect(result[0][start]).toBe('instruction');
		expect(result[0][start + 4]).toBe('code');
		expect(result[1][0]).toBe('comment');
	});
});
