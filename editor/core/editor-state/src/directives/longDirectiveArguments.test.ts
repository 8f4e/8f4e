import { describe, expect, it } from 'vitest';
import { expandLongDirectiveArguments, LongDirectiveArguments } from './longDirectiveArguments';

const atLimit = 'a'.repeat(64);
const long = 'a'.repeat(65);
const other = 'b'.repeat(100);

describe('long directive arguments', () => {
	it('extracts only individual editor directive arguments longer than 64 characters and preserves source formatting', () => {
		const bucket = new LongDirectiveArguments();
		const source = [
			`; - ${long}`, // orphan continuation
			`; @unknown ${atLimit}\t${long}  @other ${other}  `,
			`  ; -   ${long}\t${other} `,
			`push "${other}; @unknown ${long}" ; @unknown ${long}`,
			`; comment @unknown ${long}`,
			`; @doc ${long}`,
			`; - ${long}`, // documentation continuation
			`#compilerDirective ${long}`,
			`push "${long}"`,
		];
		const compact = bucket.compact(source);
		expect(compact).toEqual([
			source[0],
			`; @unknown ${atLimit}\t[long:0]  @other [long:1]  `,
			'  ; -   [long:2]\t[long:3] ',
			`push "${other}; @unknown ${long}" ; @unknown [long:4]`,
			...source.slice(4),
		]);
		expect(bucket.values).toEqual(
			new Map([
				['[long:0]', long],
				['[long:1]', other],
				['[long:2]', long],
				['[long:3]', other],
				['[long:4]', long],
			])
		);
		expect(expandLongDirectiveArguments(compact, bucket.values)).toEqual(source);
		const unchanged = bucket.compact(compact);
		expect(unchanged).toEqual(compact);
		expect(unchanged).not.toBe(compact);
	});

	it('expands only complete, valid reference arguments and never allocates a reserved missing label', () => {
		const bucket = new LongDirectiveArguments();
		const source = [`; @unknown ${long} [long:0]`, '; - [long:4]', '; comment [long:1]', 'push "[long:1]"'];
		bucket.reserveSourceReferences(source);
		const compact = bucket.compact(source);
		expect(compact).toEqual(['; @unknown [long:1] [long:0]', ...source.slice(1)]);
		expect(expandLongDirectiveArguments(compact, bucket.values)).toEqual(source);
		expect(expandLongDirectiveArguments(['; @unknown x[long:1] [long:1]x'], bucket.values)).toEqual([
			'; @unknown x[long:1] [long:1]x',
		]);
	});

	it('replaces values without changing reference identity or allocating missing references', () => {
		const bucket = new LongDirectiveArguments();
		const first = bucket.create(long);
		const second = bucket.create(long);
		const values = bucket.values;
		expect(bucket.set(first, other)).toBe(true);
		expect(bucket.set(first, other)).toBe(false);
		expect(bucket.set('[long:99]', other)).toBe(false);
		expect(bucket.values).toBe(values);
		expect(values).toEqual(
			new Map([
				[first, other],
				[second, long],
			])
		);
	});

	it('returns detached source even when no argument needs rewriting', () => {
		const bucket = new LongDirectiveArguments();
		const source = ['; @unknown short', 'push 1'];
		const compact = bucket.compact(source);
		const expanded = expandLongDirectiveArguments(source, bucket.values);
		expect(compact).toEqual(source);
		expect(expanded).toEqual(source);
		expect(compact).not.toBe(source);
		expect(expanded).not.toBe(source);
	});
});
