import type { ParsedDirectiveRecord } from '@8f4e/editor-core';

/** Match cached directive records without loading their implementations. */
export function hasDirective(directives: readonly ParsedDirectiveRecord[], name: string): boolean {
	return directives.some(directive => directive.name === name);
}

/** Match the first argument of caller-selected directives as a dotted path under the supplied root. */
export function hasDirectivePath(
	directives: readonly ParsedDirectiveRecord[],
	directiveNames: readonly string[],
	root: string
): boolean {
	return directives.some(
		directive =>
			directiveNames.includes(directive.name) &&
			(directive.args[0] === root || directive.args[0]?.startsWith(`${root}.`) === true)
	);
}
