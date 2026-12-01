import { parseFunctionDocumentationTagLine } from './parseFunctionDocumentation';
import { findInstructionCommentStart } from './parseLine';

type ParsedDirectiveLineRecord = { name: string; args: string[]; isTrailing: boolean };
type ParsedDirectiveLine = { commentStart: number; records: ParsedDirectiveLineRecord[] };

function parseDirectiveCommentSegment(segment: string, isTrailing: boolean): ParsedDirectiveLineRecord[] {
	const trimmed = segment.trim();
	if (!trimmed) {
		return [];
	}

	const tokens = trimmed.split(/\s+/);
	const directives: ParsedDirectiveLineRecord[] = [];
	let current: ParsedDirectiveLineRecord | undefined;

	for (const token of tokens) {
		const directiveMatch = token.match(/^@(\w+)$/);
		if (directiveMatch) {
			const [, name] = directiveMatch;

			if (current) {
				directives.push(current);
			}

			current = {
				name,
				args: [],
				isTrailing,
			};
			continue;
		}

		if (!current) {
			return [];
		}

		current.args.push(token);
	}

	if (current) {
		directives.push(current);
	}

	return directives;
}

/** Returns directive records and the first unquoted semicolon's offset, or -1 if there is no comment. */
export function parseDirectiveLineRecords(line: string): ParsedDirectiveLine {
	const commentStart = findInstructionCommentStart(line);
	if (commentStart === -1) {
		return { commentStart, records: [] };
	}

	const isTrailing = !/^\s*;/.test(line);
	// Function documentation may contain @-prefixed words.
	if (!isTrailing && parseFunctionDocumentationTagLine(line)) {
		return { commentStart, records: [] };
	}
	return {
		commentStart,
		records: parseDirectiveCommentSegment(line.slice(commentStart + 1), isTrailing),
	};
}
