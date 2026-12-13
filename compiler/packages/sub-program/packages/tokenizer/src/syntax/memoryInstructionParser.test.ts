import { ArgumentType } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { parseMemoryInstructionArgumentsShape } from './memoryInstructionParser';
import { classifyIdentifier } from './parseArgument';
import { SyntaxIssue } from './syntaxError';

describe('parseMemoryInstructionArgumentsShape', () => {
	it('throws when first argument is missing', () => {
		expect(() => parseMemoryInstructionArgumentsShape([])).toThrow(SyntaxIssue);
	});

	it('parses literal argument', () => {
		const result = parseMemoryInstructionArgumentsShape([{ type: ArgumentType.LITERAL, value: 3, isInteger: true }]);
		expect(result.firstArg).toEqual({ type: 'literal', value: 3 });
	});

	it('parses single-character string literal as a byte literal', () => {
		const result = parseMemoryInstructionArgumentsShape([{ type: ArgumentType.STRING_LITERAL, value: 'e' }]);
		expect(result.firstArg).toEqual({ type: 'literal', value: 101 });
	});

	it('parses multi-character string literal as anonymous split-byte-tokens', () => {
		const result = parseMemoryInstructionArgumentsShape([{ type: ArgumentType.STRING_LITERAL, value: 'AB' }]);
		expect(result.firstArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'literal', value: 65 },
				{ type: 'literal', value: 66 },
			],
		});
	});

	it.each([
		'&buffer',
		'&mod:buffer',
		'&mod:0',
		'&this:0',
		'end(buffer)',
		'end(mod:buffer)',
		'count(buffer)',
		'sizeof(buffer)',
		'min(buffer)',
		'max(buffer)',
		'count(mod:buffer)',
		'sizeof(mod:buffer)',
		'min(mod:buffer)',
		'max(mod:buffer)',
		'count(*pointer)',
		'sizeof(*pointer)',
		'min(*pointer)',
		'max(*pointer)',
		'*pointer',
	])('records %s as unresolved in the scalar declaration shape', value => {
		const argument = classifyIdentifier(value);
		expect(parseMemoryInstructionArgumentsShape([argument])).toEqual({
			firstArg: { type: 'unresolved-reference' },
		});
		expect(parseMemoryInstructionArgumentsShape([classifyIdentifier('destination'), argument])).toEqual({
			firstArg: { type: 'identifier', value: 'destination' },
			secondArg: { type: 'unresolved-reference' },
		});
	});

	it('parses identifier argument', () => {
		const result = parseMemoryInstructionArgumentsShape([classifyIdentifier('foo')]);
		expect(result.firstArg).toEqual({ type: 'identifier', value: 'foo' });
	});

	it('parses second argument when provided', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			{ type: ArgumentType.LITERAL, value: 7, isInteger: true },
		]);
		expect(result.secondArg).toEqual({ type: 'literal', value: 7 });
	});

	it('parses single-character string literal as a named declaration default', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			{ type: ArgumentType.STRING_LITERAL, value: 'e' },
		]);
		expect(result.firstArg).toEqual({ type: 'identifier', value: 'foo' });
		expect(result.secondArg).toEqual({ type: 'literal', value: 101 });
	});

	it('parses multi-character string literal as a named split-byte default', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			{ type: ArgumentType.STRING_LITERAL, value: 'AB' },
		]);
		expect(result.firstArg).toEqual({ type: 'identifier', value: 'foo' });
		expect(result.secondArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'literal', value: 65 },
				{ type: 'literal', value: 66 },
			],
		});
	});

	it('parses single constant-style identifier as constant-identifier (rejected by semantic phase)', () => {
		const result = parseMemoryInstructionArgumentsShape([classifyIdentifier('MY_CONST')]);
		expect(result.firstArg).toEqual({ type: 'constant-identifier', value: 'MY_CONST' });
		expect(result.secondArg).toBeUndefined();
	});

	it('parses two constant-style identifiers as anonymous split-byte-tokens', () => {
		const result = parseMemoryInstructionArgumentsShape([classifyIdentifier('HI'), classifyIdentifier('LO')]);
		expect(result.firstArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'identifier', value: 'HI' },
				{ type: 'identifier', value: 'LO' },
			],
		});
		expect(result.secondArg).toBeUndefined();
	});

	it('parses named declaration with two constant identifiers as split-byte-tokens in secondArg', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			classifyIdentifier('HI'),
			classifyIdentifier('LO'),
		]);
		expect(result.firstArg).toEqual({ type: 'identifier', value: 'foo' });
		expect(result.secondArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'identifier', value: 'HI' },
				{ type: 'identifier', value: 'LO' },
			],
		});
	});

	it('parses named declaration with mixed byte literal and constant identifier as split-byte-tokens', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			{ type: ArgumentType.LITERAL, value: 0xa8, isInteger: true, isHex: true },
			classifyIdentifier('HI'),
		]);
		expect(result.secondArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'literal', value: 0xa8 },
				{ type: 'identifier', value: 'HI' },
			],
		});
	});

	it('flattens string literals inside split-byte token sequences', () => {
		const result = parseMemoryInstructionArgumentsShape([
			classifyIdentifier('foo'),
			{ type: ArgumentType.STRING_LITERAL, value: 'AB' },
			{ type: ArgumentType.LITERAL, value: 0x43, isInteger: true, isHex: true },
		]);
		expect(result.secondArg).toEqual({
			type: 'split-byte-tokens',
			tokens: [
				{ type: 'literal', value: 65 },
				{ type: 'literal', value: 66 },
				{ type: 'literal', value: 0x43 },
			],
		});
	});

	it('throws when constant-style identifier is followed by a special reference', () => {
		expect(() => parseMemoryInstructionArgumentsShape([classifyIdentifier('HI'), classifyIdentifier('&buf')])).toThrow(
			SyntaxIssue
		);
	});
});
