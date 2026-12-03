import { parseDirectiveLineRecord } from '../parseDirectiveLineRecord';

/**
 * Removes every matching directive, preserving instructions with trailing directives.
 *
 * @param code - Array of code lines
 * @param name - Name of the directive to remove (e.g., 'group', 'watch')
 * @returns New array with directive lines removed
 *
 * @example
 * ```typescript
 * const code = ['module test', '; @group myGroup', '; @testDirective', 'moduleEnd'];
 * const filtered = removeDirective(code, 'group');
 * // Returns: ['module test', '; @testDirective', 'moduleEnd']
 * ```
 */
export function removeDirective(code: string[], name: string): string[] {
	return code.flatMap(line => {
		const { commentStart, record } = parseDirectiveLineRecord(line);
		if (record?.name !== name) return [line];
		return record.isTrailing ? [line.slice(0, commentStart).trimEnd()] : [];
	});
}
