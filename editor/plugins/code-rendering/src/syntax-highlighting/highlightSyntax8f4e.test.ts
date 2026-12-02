import { describe, expect, it } from 'vitest';
import { noDirectiveLine, syntaxFonts } from './__tests__/testUtils';
import highlightSyntax8f4e from './highlightSyntax8f4e';

describe('highlightSyntax8f4e', () => {
	it('highlights instructions, binary literals, comments, and runtime directives', () => {
		const line = 'push 0b10 ; @watch value';
		const [colors] = highlightSyntax8f4e([line], [{ commentStart: 10, directiveMarkerPositions: [12] }], syntaxFonts);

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
		const [colors] = highlightSyntax8f4e(
			['; push 0b10'],
			[{ commentStart: 0, directiveMarkerPositions: [] }],
			syntaxFonts
		);

		expect(colors[0]).toBe('comment');
		expect(colors.slice(1)).toEqual(new Array(colors.length - 1).fill(undefined));
	});

	it('uses the supplied comment boundary and trailing marker rather than lookalikes in the source', () => {
		const line = 'push "a; @label" ; @watch value';
		const [colors] = highlightSyntax8f4e([line], [{ commentStart: 17, directiveMarkerPositions: [19] }], syntaxFonts);

		expect(colors[line.indexOf(';')]).toBeUndefined();
		expect(colors[line.indexOf('@label')]).toBeUndefined();
		expect(colors[line.lastIndexOf(';')]).toBe('comment');
		expect(colors[line.indexOf('@watch')]).toBe('code');
		expect(colors[line.indexOf('@watch') + 1]).toBe('comment');
	});

	it('does not highlight possible markers when no comment is supplied', () => {
		const line = 'push "a; @label';
		const [colors] = highlightSyntax8f4e([line], [noDirectiveLine], syntaxFonts);

		expect(colors[line.indexOf(';')]).toBeUndefined();
		expect(colors[line.indexOf('@label')]).toBeUndefined();
	});

	it('highlights project group instructions', () => {
		const colors = highlightSyntax8f4e(
			['group audio', 'expose level &voice:level', 'groupEnd'],
			[noDirectiveLine, noDirectiveLine, noDirectiveLine],
			syntaxFonts
		);

		expect(colors.map(line => line[0])).toEqual(['instruction', 'instruction', 'instruction']);
	});
});
