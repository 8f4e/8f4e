import type { ParsedDirectiveRecord, RuntimeDirectiveLinePresentation } from '@8f4e/editor-state-types';
import { parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';
import { parseDirectiveLineRecords } from './parseDirectiveLineRecords';

export interface DirectiveComment {
	name: string;
	args: string[];
}

function parseDirectiveContinuationArgs(line: string): string[] | undefined {
	const continuationMatch = line.match(/^\s*;\s*-(?:\s+(.*))?$/);
	if (!continuationMatch) {
		return undefined;
	}

	const argsSegment = continuationMatch[1]?.trim();
	return argsSegment ? argsSegment.split(/\s+/) : [];
}

/** Ordinary comment text excludes documentation, directives and their continuation syntax. */
export function isOrdinaryCommentLine(line: string): boolean {
	return (
		/^\s*;/.test(line) &&
		!parseFunctionDocumentationTagLine(line) &&
		parseDirectiveContinuationArgs(line) === undefined &&
		parseDirectiveLineRecords(line).records.length === 0
	);
}

export function parseDirectiveRecords(
	code: string[],
	directiveLines?: RuntimeDirectiveLinePresentation[]
): ParsedDirectiveRecord[] {
	const records: ParsedDirectiveRecord[] = [];
	let previousRecord: ParsedDirectiveRecord | undefined;

	for (let sourceLineIndex = 0; sourceLineIndex < code.length; sourceLineIndex++) {
		const line = code[sourceLineIndex];
		const continuationArgs = parseDirectiveContinuationArgs(line);
		if (continuationArgs) {
			if (previousRecord && continuationArgs.length > 0) {
				previousRecord.args.push(...continuationArgs);
			}
			if (!directiveLines) continue;
		}

		const directiveMarkerPositions: number[] | undefined = directiveLines ? [] : undefined;
		const { commentStart, records: parsedLineRecords } = parseDirectiveLineRecords(line, directiveMarkerPositions);
		if (directiveLines && directiveMarkerPositions) {
			directiveLines.push({ commentStart, directiveMarkerPositions });
		}
		if (continuationArgs) continue;

		const lineRecords = parsedLineRecords.map(parsed => ({
			name: parsed.name,
			args: parsed.args,
			sourceLineIndex,
			isTrailing: parsed.isTrailing,
		}));

		if (lineRecords.length === 0) {
			previousRecord = undefined;
			continue;
		}

		records.push(...lineRecords);
		previousRecord = lineRecords[lineRecords.length - 1];
	}

	return records;
}

/** Prepares directive records and one set of highlighting positions per physical source line. */
export function prepareRuntimeDirectives(code: string[]): {
	records: ParsedDirectiveRecord[];
	directiveLines: readonly RuntimeDirectiveLinePresentation[];
} {
	const directiveLines: RuntimeDirectiveLinePresentation[] = [];
	return { records: parseDirectiveRecords(code, directiveLines), directiveLines };
}

export function serializeDirectiveComments(directives: DirectiveComment[]): string | undefined {
	if (directives.length === 0) {
		return undefined;
	}

	return `; ${directives
		.map(({ name, args }) => (args.length > 0 ? `@${name} ${args.join(' ')}` : `@${name}`))
		.join(' ')}`;
}

/**
 * Selects matching records and resolves aliases to canonical directive names.
 * Preserves source order, duplicates, and source context without reparsing source.
 */
export function matchRuntimeDirectives(
	records: readonly ParsedDirectiveRecord[],
	definitions: readonly { name: string; aliases?: readonly string[] }[]
): ParsedDirectiveRecord[] {
	const definitionEntries = definitions.flatMap(definition =>
		[definition.name, ...(definition.aliases ?? [])].map(name => [name, definition] as const)
	);
	const definitionsByName = new Map(definitionEntries);

	return records.flatMap(record => {
		const definition = definitionsByName.get(record.name);
		if (!definition) {
			return [];
		}

		return [{ ...record, name: definition.name }];
	});
}
