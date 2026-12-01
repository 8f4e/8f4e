/**
 * Highlights only the `@` marker of editor directives as code. The directive
 * name and arguments retain the surrounding comment style.
 */
export default function highlightEditorDirective<T>(
	markerPositions: readonly number[],
	colors: Array<T | undefined>,
	code: T,
	comment: T
): void {
	for (const directiveStart of markerPositions) {
		colors[directiveStart] = code;
		colors[directiveStart + 1] = comment;
	}
}
