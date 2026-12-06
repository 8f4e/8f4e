import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
	isOrdinaryCommentLine,
	matchRuntimeDirectives,
	parseDirectiveRecords,
	prepareRuntimeDirectives,
	serializeDirectiveComment,
} from './directiveRecords';

describe('parseDirectiveRecords', () => {
	it('publishes readonly records and argument collections', () => {
		const check = (block: EditorCodeBlock) => {
			const parsed = parseDirectiveRecords(['; @plot buffer']);
			// @ts-expect-error Published arrays cannot be extended.
			parsed.push(parsed[0]);
			// @ts-expect-error Existing entries cannot be replaced.
			block.parsedDirectives[0] = parsed[0];
			const { records } = prepareRuntimeDirectives(block.code);
			// @ts-expect-error Published records cannot be changed.
			records[0].name = 'watch';
			// @ts-expect-error Published argument arrays cannot be changed.
			records[0].args[0] = 'other';
		};
		expectTypeOf(check).toBeFunction();
	});

	it.each(['; @doc Use @pos for placement.', '; @param value A value marked @watch.', '; @returns @hide'])(
		'keeps documentation prose out of runtime directives: %s',
		line => {
			expect(parseDirectiveRecords([line])).toEqual([]);
			expect(isOrdinaryCommentLine(line)).toBe(false);
		}
	);

	it('does not attach documentation continuations to preceding runtime directives', () => {
		expect(parseDirectiveRecords(['; @pos 1 2', '; @doc Description.', '; - Additional text.'])).toEqual([
			{ name: 'pos', args: ['1', '2'], isTrailing: false, sourceLineIndex: 0 },
		]);
	});

	it.each([
		{ line: '; @hide', isTrailing: false },
		{ line: 'module sample ; @hide', isTrailing: true },
	])('retains source context for directives: $line', ({ line, isTrailing }) => {
		expect(parseDirectiveRecords(['module sample', line]).filter(record => record.name === 'hide')).toEqual([
			{
				name: 'hide',
				args: [],
				isTrailing,
				sourceLineIndex: 1,
			},
		]);
	});

	it('treats later directive-like tokens as arguments, including on continuation lines', () => {
		expect(parseDirectiveRecords(['; @pos 1 2 @hide', 'int value 1 ; @watch @hide', '; - @more'])).toEqual([
			{ name: 'pos', args: ['1', '2', '@hide'], isTrailing: false, sourceLineIndex: 0 },
			{ name: 'watch', args: ['@hide', '@more'], isTrailing: true, sourceLineIndex: 1 },
		]);
	});

	it.each(['; mention @hide in prose', 'int value 1 ; mention @hide in prose', 'push "a; @hide label"'])(
		'ignores directive-like text in prose or quoted source: %s',
		line => {
			expect(parseDirectiveRecords([line])).toEqual([]);
		}
	);

	it('reads trailing directives after the first unquoted semicolon', () => {
		expect(parseDirectiveRecords(['push "a; @hide" ; @watch'])).toEqual([
			{ name: 'watch', args: [], sourceLineIndex: 0, isTrailing: true },
		]);
	});
});

describe('prepareRuntimeDirectives', () => {
	it('keeps highlighting spans for real comments without interpreting prose or documentation as directives', () => {
		const quoted = 'push "a; @hide" ; @watch value @hide';
		const prose = '; See @watch, and;@hide';
		const docs = '; @doc See @watch';
		const continuation = '; - @watch';
		const { directiveLines, records } = prepareRuntimeDirectives([
			'push "a; @hide"',
			quoted,
			prose,
			docs,
			continuation,
		]);

		expect(directiveLines).toEqual([
			{ commentStart: -1, directiveMarkerPositions: [] },
			{
				commentStart: quoted.lastIndexOf(';'),
				directiveMarkerPositions: [quoted.indexOf('@watch')],
			},
			{ commentStart: 0, directiveMarkerPositions: [prose.indexOf('@watch'), prose.indexOf('@hide')] },
			{ commentStart: 0, directiveMarkerPositions: [docs.indexOf('@doc'), docs.indexOf('@watch')] },
			{ commentStart: 0, directiveMarkerPositions: [continuation.indexOf('@watch')] },
		]);
		expect(records).toEqual([{ name: 'watch', args: ['value', '@hide'], isTrailing: true, sourceLineIndex: 1 }]);
	});

	it('highlights only the first marker of a runtime directive with continuation arguments', () => {
		const { directiveLines, records } = prepareRuntimeDirectives(['; @unknown @argument', '; - @more', '; - @again']);
		expect(directiveLines.map(line => line.directiveMarkerPositions)).toEqual([[2], [], []]);
		expect(records[0].args).toEqual(['@argument', '@more', '@again']);
	});

	it('does not interpret punctuation attached to a directive name', () => {
		const { directiveLines, records } = prepareRuntimeDirectives(['; @watch, value']);
		expect(directiveLines[0].directiveMarkerPositions).toEqual([2]);
		expect(records).toEqual([]);
	});

	it('retains the original labels of resolved arguments at their logical argument positions', () => {
		const { records } = prepareRuntimeDirectives(
			['; @unknown first [long:0]', '; - [long:1] [long:99]', '; @other inline'],
			new Map([
				['[long:0]', 'same'],
				['[long:1]', 'same'],
			])
		);
		expect(records[0].args).toEqual(['first', 'same', 'same', '[long:99]']);
		expect(records[0].longArgumentReferences).toEqual([undefined, '[long:0]', '[long:1]', undefined]);
		expect(records[1].longArgumentReferences).toBeUndefined();
	});
});

describe('serializeDirectiveComment', () => {
	it('serializes full-line runtime directives into canonical source', () => {
		expect(serializeDirectiveComment('group', ['audio', 'nonstick'])).toBe('; @group audio nonstick');
		expect(serializeDirectiveComment('testDirective', [])).toBe('; @testDirective');
	});
});

describe('matchRuntimeDirectives', () => {
	const definitions = [{ name: 'watch', aliases: ['w'] }, { name: 'plot' }];

	it('normalizes aliases without changing cached records or losing source context', () => {
		const records = parseDirectiveRecords(['int value 1 ; @w']);
		const [match] = matchRuntimeDirectives(records, definitions);
		expect(match).toEqual({ ...records[0], name: 'watch' });
		expect(match).not.toBe(records[0]);
		expect(match.args).toBe(records[0].args);
		expect(records[0].name).toBe('w');
		expect(records[0].isTrailing).toBe(true);
	});

	it('uses the last matching definition when definitions overlap', () => {
		const records = parseDirectiveRecords(['; @w value']);
		expect(matchRuntimeDirectives(records, [...definitions, { name: 'other', aliases: ['w'] }])).toEqual([
			{ ...records[0], name: 'other' },
		]);
	});

	it.each(['; @plot buffer 4', 'push 1 ; @plot buffer 4'])(
		'accepts standalone and trailing directives uniformly: %s',
		line => {
			const records = parseDirectiveRecords([line]);
			expect(matchRuntimeDirectives(records, definitions)).toEqual(records);
		}
	);

	it('preserves order, duplicates, and continuation arguments', () => {
		const records = parseDirectiveRecords(['; @w first', '; @plot buffer', '; - 4', 'int value 0 ; @w', '; @w second']);
		const matches = matchRuntimeDirectives(records, definitions);
		expect(matches).toEqual([
			{ ...records[0], name: 'watch' },
			{ ...records[1], args: ['buffer', '4'] },
			{ ...records[2], name: 'watch' },
			{ ...records[3], name: 'watch' },
		]);
		expect(matches[1]).toBe(records[1]);
	});

	it('leaves unknown records available for features installed later', () => {
		const records = parseDirectiveRecords(['; @future setting', '; @w value']);
		expect(matchRuntimeDirectives(records, definitions)).toEqual([{ ...records[1], name: 'watch' }]);
		expect(matchRuntimeDirectives(records, [{ name: 'future' }])).toEqual([records[0]]);
		expect(records).toHaveLength(2);
	});

	it('skips unresolved long arguments while retaining raw records and matching resolved values', () => {
		const { records } = prepareRuntimeDirectives(
			['; @w [long:1]', '; @plot buffer', '; - [long:2]', '; @w [long:3]', '; @w inline'],
			new Map([['[long:3]', 'resolved']])
		);
		expect(matchRuntimeDirectives(records, definitions)).toEqual([
			{ ...records[2], name: 'watch' },
			{ ...records[3], name: 'watch' },
		]);
		expect(records.map(record => record.args)).toEqual([
			['[long:1]'],
			['buffer', '[long:2]'],
			['resolved'],
			['inline'],
		]);
	});
});
