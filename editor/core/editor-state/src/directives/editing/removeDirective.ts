import { rewriteDirectives } from './rewriteDirectives';

/**
 * Removes every matching directive and its continuation lines, preserving trailing instructions.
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
export function removeDirective(code: readonly string[], name: string): string[] {
	return rewriteDirectives(code, name, (_args, instructionPrefix) => instructionPrefix?.trimEnd());
}
