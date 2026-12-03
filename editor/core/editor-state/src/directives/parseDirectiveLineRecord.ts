import { findInstructionCommentStart, parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';

type DirectiveLineRecord = { name: string; args: string[]; isTrailing: boolean };

/** Parses the single directive on a line and optionally collects markers used to color comment text. */
export function parseDirectiveLineRecord(
	line: string,
	directiveMarkerPositions?: number[],
	visitArgument?: (argument: string, column: number) => void
): { commentStart: number; record?: DirectiveLineRecord } {
	const commentStart = findInstructionCommentStart(line);
	if (commentStart === -1) return { commentStart };

	const isTrailing = !/^\s*;/.test(line);
	// Function documentation is highlighted but never interpreted as a runtime directive.
	let parseRecord = isTrailing || !parseFunctionDocumentationTagLine(line);
	let record: DirectiveLineRecord | undefined;
	for (const { 0: token, index } of line.slice(commentStart + 1).matchAll(/\S+/g)) {
		if (directiveMarkerPositions && !record) {
			// Preserve marker-like words in prose and documentation, but not in runtime directive arguments.
			for (const marker of token.matchAll(/(?:^|;)@(?=\w)/g)) {
				directiveMarkerPositions.push(commentStart + index + marker.index + marker[0].length);
			}
		}
		if (!parseRecord) {
			if (!directiveMarkerPositions) break;
			continue;
		}

		if (record) {
			record.args.push(token);
			visitArgument?.(token, commentStart + 1 + index);
		} else {
			const name = /^@(\w+)$/.exec(token)?.[1];
			if (name) record = { name, args: [], isTrailing };
			else parseRecord = false;
		}
	}
	return { commentStart, record };
}
