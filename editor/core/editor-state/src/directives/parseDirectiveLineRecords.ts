import { findInstructionCommentStart, parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';

type DirectiveLineRecord = { name: string; args: string[]; isTrailing: boolean };

/** Parses directives and optionally collects the @ markers used to color comment text. */
export function parseDirectiveLineRecords(
	line: string,
	directiveMarkerPositions?: number[],
	visitArgument?: (argument: string, column: number) => void
): { commentStart: number; records: DirectiveLineRecord[] } {
	const commentStart = findInstructionCommentStart(line);
	const records: DirectiveLineRecord[] = [];
	if (commentStart === -1) return { commentStart, records };

	const isTrailing = !/^\s*;/.test(line);
	// Function documentation is highlighted but never interpreted as a runtime directive.
	let parseRecords = isTrailing || !parseFunctionDocumentationTagLine(line);
	let current: DirectiveLineRecord | undefined;
	for (const { 0: token, index } of line.slice(commentStart + 1).matchAll(/\S+/g)) {
		if (directiveMarkerPositions) {
			// Preserve highlighting for marker-like words in prose and documentation, not just parsed directives.
			for (const marker of token.matchAll(/(?:^|;)@(?=\w)/g)) {
				directiveMarkerPositions.push(commentStart + index + marker.index + marker[0].length);
			}
		}
		if (!parseRecords) {
			if (!directiveMarkerPositions) break;
			continue;
		}

		const name = /^@(\w+)$/.exec(token)?.[1];
		if (name) {
			current = { name, args: [], isTrailing };
			records.push(current);
		} else if (current) {
			current.args.push(token);
			visitArgument?.(token, commentStart + 1 + index);
		} else {
			parseRecords = false;
		}
	}
	return { commentStart, records };
}
