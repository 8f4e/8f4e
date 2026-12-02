import type { ValidatedAST } from '@8f4e/language-spec';
import { parseSourceBlock } from '../src';

/** Unwraps valid source fixtures; tests for invalid syntax inspect the parser's failure result directly. */
export function parseValidSourceBlock(code: readonly string[]): ValidatedAST {
	const result = parseSourceBlock(code);
	if (!result.ok) throw new Error(result.issue.message);
	return result.value;
}
