import { findInstructionCommentStart, parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';

type DirectiveLineRecord = { name: string; args: string[]; isTrailing: boolean };

/** Parses the single directive on a line and optionally collects the recognized marker column. */
export function parseDirectiveLineRecord(
	line: string,
	directiveMarkerPositions?: number[],
	visitArgument?: (argument: string, column: number) => void
): { commentStart: number; record?: DirectiveLineRecord } {
	const commentStart = findInstructionCommentStart(line);
	if (commentStart === -1) return { commentStart };

	const isTrailing = !/^\s*;/.test(line);
	// Function documentation tags are highlighted, but their body text is not scanned for directives.
	if (!isTrailing && parseFunctionDocumentationTagLine(line)) {
		if (directiveMarkerPositions) {
			const markerIndex = line.indexOf('@', commentStart + 1);
			if (markerIndex !== -1) directiveMarkerPositions.push(markerIndex);
		}
		return { commentStart };
	}

	let record: DirectiveLineRecord | undefined;
	for (const { 0: token, index } of line.slice(commentStart + 1).matchAll(/\S+/g)) {
		if (record) {
			record.args.push(token);
			visitArgument?.(token, commentStart + 1 + index);
		} else {
			const name = /^@(\w+)$/.exec(token)?.[1];
			if (!name) break;
			record = { name, args: [], isTrailing };
			directiveMarkerPositions?.push(commentStart + 1 + index);
		}
	}
	return { commentStart, record };
}
