import type { TestAssertionResult } from '@8f4e/test-runner';
import { describe, expect, it } from 'vitest';
import assertionErrors from './assertionErrors';

describe('assertion errors', () => {
	it('reports the first failed invocation per source site and excludes included or unowned sites', () => {
		const site = {
			siteId: 0,
			instruction: 'assertEqual' as const,
			projectBlockId: 7,
			projectGroupPath: 'nested',
			codeBlockType: 'module' as const,
			codeBlockId: 'checks',
			lineNumber: 2,
		};
		const failure = { site, passed: false, expected: 9, received: 10, assertIndex: 0 };
		const assertions: TestAssertionResult[] = [
			{ ...failure, passed: true, received: 9 },
			failure,
			{ ...failure, received: 11 },
			{
				...failure,
				site: { ...site, siteId: 1, source: { kind: 'include', includeId: 'std/checks', symbolName: 'check' } },
			},
			{ ...failure, site: { ...site, siteId: 2, projectBlockId: undefined } },
		];
		expect(assertionErrors(assertions)).toEqual([
			{ codeBlockId: 7, projectPath: 'nested', lineNumber: 2, message: 'Assertion failed: expected 9, received 10' },
		]);
	});
});
