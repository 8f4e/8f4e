import { parseProjectSource } from '@8f4e/project-preparser';
import { describe, expect, it } from 'vitest';
import { hasTestEntry } from './index';

describe('hasTestEntry', () => {
	it('recognizes test modules in nested groups', () => {
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
entry test
group outer
entry main
group inner
entry main
module testModule
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`)
			)
		).toBe(true);
	});

	it('recognizes a root function exported as test, including comments', () => {
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
function helper
#export test ; public entry
functionEnd`)
			)
		).toBe(true);
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
function test
#export
functionEnd`)
			)
		).toBe(true);
	});

	it('recognizes an empty declared test entry', () => {
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
entry test
entryEnd`)
			)
		).toBe(true);
	});

	it('ignores unexported and nested test functions', () => {
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
function test
functionEnd`)
			)
		).toBe(false);
		expect(
			hasTestEntry(
				parseProjectSource(`8f4e/v1
entry main
group inner
function test
#export
functionEnd
entry main
entryEnd
groupEnd
entryEnd`)
			)
		).toBe(false);
	});
});
