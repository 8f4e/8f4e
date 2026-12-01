/**
 * Highlights only the `@` marker of editor directives as code. The directive
 * name and arguments retain the surrounding comment style.
 */
export default function highlightEditorDirective<T>(
	line: string,
	commentStart: number,
	colors: Array<T | undefined>,
	code: T,
	comment: T
): void {
	if (commentStart === -1) return;
	for (const directiveMatch of line.slice(commentStart).matchAll(/(?:;|\s)@(?=\w+)/g)) {
		const directiveStart = commentStart + directiveMatch.index + 1;

		colors[directiveStart] = code;
		colors[directiveStart + 1] = comment;
	}
}
