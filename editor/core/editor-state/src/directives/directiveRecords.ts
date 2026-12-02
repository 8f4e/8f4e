import type { ParsedDirectiveRecord, RuntimeDirectiveLinePresentation } from '@8f4e/editor-state-types';
import { parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';
import { parseDirectiveLineRecords } from './parseDirectiveLineRecords';

export interface DirectiveComment {
	name: string;
	args: string[];
}

function parseDirectiveContinuationArgs(
	line: string,
	visitArgument?: (argument: string, column: number) => void
): string[] | undefined {
	const continuationMatch = line.match(/^\s*;\s*-(?:\s+(.*))?$/);
	if (!continuationMatch) {
		return undefined;
	}

	const argsSegment = continuationMatch[1] ?? '';
	if (!visitArgument) {
		const trimmed = argsSegment.trim();
		return trimmed ? trimmed.split(/\s+/) : [];
	}
	return Array.from(argsSegment.matchAll(/\S+/g), ({ 0: argument, index }) => {
		visitArgument(argument, line.length - argsSegment.length + index);
		return argument;
	});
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
	code: readonly string[],
	directiveLines?: RuntimeDirectiveLinePresentation[],
	visitArgument?: (argument: string, row: number, column: number) => void
): ParsedDirectiveRecord[] {
	const records: ParsedDirectiveRecord[] = [];
	let previousRecord: ParsedDirectiveRecord | undefined;

	for (let sourceLineIndex = 0; sourceLineIndex < code.length; sourceLineIndex++) {
		const line = code[sourceLineIndex];
		const visitLineArgument =
			visitArgument && ((argument: string, column: number) => visitArgument(argument, sourceLineIndex, column));
		const continuationArgs = parseDirectiveContinuationArgs(line, previousRecord ? visitLineArgument : undefined);
		if (continuationArgs) {
			if (previousRecord && continuationArgs.length > 0) {
				previousRecord.args.push(...continuationArgs);
			}
			if (!directiveLines) continue;
		}

		const directiveMarkerPositions: number[] | undefined = directiveLines ? [] : undefined;
		const { commentStart, records: parsedLineRecords } = parseDirectiveLineRecords(
			line,
			directiveMarkerPositions,
			continuationArgs ? undefined : visitLineArgument
		);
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
export function prepareRuntimeDirectives(
	code: string[],
	longArguments?: ReadonlyMap<string, string>
): {
	records: ParsedDirectiveRecord[];
	directiveLines: readonly RuntimeDirectiveLinePresentation[];
} {
	const directiveLines: RuntimeDirectiveLinePresentation[] = [];
	const records = parseDirectiveRecords(code, directiveLines);
	if (longArguments?.size) {
		for (const record of records) {
			const { args } = record;
			let references: (string | undefined)[] | undefined;
			for (let index = 0; index < args.length; index++) {
				const value = longArguments.get(args[index]);
				if (value === undefined) continue;
				references ??= Array<string | undefined>(args.length).fill(undefined);
				references[index] = args[index];
				args[index] = value;
			}
			if (references) record.longArgumentReferences = references;
		}
	}
	return { records, directiveLines };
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
