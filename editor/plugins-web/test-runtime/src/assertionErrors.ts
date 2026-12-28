import type { CodeError } from '@8f4e/editor-state-types';
import { formatAssertionExpectation, type TestAssertionResult } from '@8f4e/test-runner';

export default function assertionErrors(assertions: TestAssertionResult[]): CodeError[] {
	const failedSites = new Set<number>();
	return assertions.flatMap(assertion => {
		const { site, passed } = assertion;
		if (passed || site.source || site.projectBlockId === undefined || failedSites.has(site.siteId)) return [];
		failedSites.add(site.siteId);
		return [
			{
				codeBlockId: site.projectBlockId,
				projectPath: site.projectGroupPath,
				lineNumber: site.lineNumber,
				message: `Assertion failed: ${formatAssertionExpectation(assertion)}`,
			},
		];
	});
}
