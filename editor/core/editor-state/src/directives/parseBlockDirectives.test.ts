import { describe, expect, it } from 'vitest';

import { parseBlockDirectives } from './parseBlockDirectives';

describe('parseBlockDirectives', () => {
	it('should return an empty array for code with no directives', () => {
		expect(parseBlockDirectives(['module test', 'push 1', 'moduleEnd'])).toEqual([]);
	});

	it('should parse an editor directive (@)', () => {
		expect(parseBlockDirectives(['; @pos 10 20'])).toEqual([
			{
				name: 'pos',
				args: ['10', '20'],
				sourceLineIndex: 0,
				isTrailing: false,
			},
		]);
	});

	it('should parse unknown editor directive names', () => {
		expect(parseBlockDirectives(['; @custom'])).toEqual([
			{ name: 'custom', args: [], sourceLineIndex: 0, isTrailing: false },
		]);
	});

	it('should parse directives with no arguments', () => {
		expect(parseBlockDirectives(['; @disabled'])).toEqual([
			{ name: 'disabled', args: [], sourceLineIndex: 0, isTrailing: false },
		]);
	});

	it('should record the correct sourceLineIndex for each directive', () => {
		const code = ['module test', '; @pos 5 10', 'push 1', '; @testDirective', 'moduleEnd'];
		expect(parseBlockDirectives(code)).toEqual([
			{ name: 'pos', args: ['5', '10'], sourceLineIndex: 1, isTrailing: false },
			{
				name: 'testDirective',
				args: [],
				sourceLineIndex: 3,
				isTrailing: false,
			},
		]);
	});

	it('should ignore plain comments', () => {
		expect(parseBlockDirectives(['; this is a plain comment'])).toEqual([]);
	});

	it('should ignore non-comment lines', () => {
		expect(parseBlockDirectives(['push 1', 'pop', 'add'])).toEqual([]);
	});

	it('should parse directives with leading whitespace', () => {
		expect(parseBlockDirectives(['   ; @group myGroup'])).toEqual([
			{
				name: 'group',
				args: ['myGroup'],
				sourceLineIndex: 0,
				isTrailing: false,
			},
		]);
	});

	it('should parse multiple directives from a block', () => {
		const code = ['; @pos 0 0', '; @disabled', '; @testDirective'];
		expect(parseBlockDirectives(code)).toEqual([
			{ name: 'pos', args: ['0', '0'], sourceLineIndex: 0, isTrailing: false },
			{ name: 'disabled', args: [], sourceLineIndex: 1, isTrailing: false },
			{
				name: 'testDirective',
				args: [],
				sourceLineIndex: 2,
				isTrailing: false,
			},
		]);
	});

	it('should parse trailing inline editor directives', () => {
		expect(parseBlockDirectives(['int foo 1 ; @watch'])).toEqual([
			{ name: 'watch', args: [], sourceLineIndex: 0, isTrailing: true },
		]);
	});

	it('should parse multiple directives from a single comment line', () => {
		expect(parseBlockDirectives(['; @pos 1 2 @testDirective'])).toEqual([
			{
				name: 'pos',
				args: ['1', '2'],
				sourceLineIndex: 0,
				isTrailing: false,
			},
			{
				name: 'testDirective',
				args: [],
				sourceLineIndex: 0,
				isTrailing: false,
			},
		]);
	});

	it('should append dash continuation comment arguments to the previous directive', () => {
		expect(parseBlockDirectives(['; @config', '; - settings.target', '; - frame:buffer'])).toEqual([
			{
				name: 'config',
				args: ['settings.target', 'frame:buffer'],
				sourceLineIndex: 0,
				isTrailing: false,
			},
		]);
	});

	it('should ignore dash continuation comments without a previous directive', () => {
		expect(parseBlockDirectives(['; - orphan', '; @testDirective'])).toEqual([
			{
				name: 'testDirective',
				args: [],
				sourceLineIndex: 1,
				isTrailing: false,
			},
		]);
	});

	it('should handle an empty code array', () => {
		expect(parseBlockDirectives([])).toEqual([]);
	});
});
