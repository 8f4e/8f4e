import { serializeDirectiveComment } from '../directiveRecords';
import { rewriteDirectives } from './rewriteDirectives';

/**
 * Updates the complete argument list of every matching directive in code.
 *
 * Passes all arguments, including continuation lines, to the updater and replaces
 * the logical directive with a canonical single-line form.
 *
 * @param code - Array of code lines
 * @param name - Directive name to update (e.g., 'group')
 * @param updater - Function that receives current args and returns new args
 * @returns New code array with updated directive lines
 *
 * @example
 * ```typescript
 * const code = ['module test', '; @group audio', 'moduleEnd'];
 * const updated = updateDirectiveArgs(code, 'group', ([name]) => [name, 'nonstick']);
 * // Result: ['module test', '; @group audio nonstick', 'moduleEnd']
 * ```
 */
export function updateDirectiveArgs(code: string[], name: string, updater: (args: string[]) => string[]): string[] {
	return rewriteDirectives(
		code,
		name,
		(args, instructionPrefix) => (instructionPrefix ?? '') + serializeDirectiveComment(name, updater(args))
	);
}
