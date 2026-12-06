import type { ParsedDirectiveRecord, RuntimeDirectiveLinePresentation } from '@8f4e/editor-state-types';
import { parseFunctionDocumentationTagLine } from '@8f4e/tokenizer';
import { parseDirectiveLineRecord } from './parseDirectiveLineRecord';

const LONG_ARGUMENT_REFERENCE_PATTERN = /^\[long:\d+\]$/;

export function isLongDirectiveArgumentReference(argument: string): boolean {
	return LONG_ARGUMENT_REFERENCE_PATTERN.test(argument);
}

export function parseDirectiveContinuationArgs(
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
		parseDirectiveLineRecord(line).record === undefined
	);
}

type DirectiveRecordBuilder = Omit<ParsedDirectiveRecord, 'args' | 'longArgumentReferences'> & {
	args: string[];
	longArgumentReferences?: ParsedDirectiveRecord['longArgumentReferences'];
};

function buildDirectiveRecords(
	code: readonly string[],
	directiveLines?: RuntimeDirectiveLinePresentation[],
	visitArgument?: (argument: string, row: number, column: number) => void
): DirectiveRecordBuilder[] {
	const records: DirectiveRecordBuilder[] = [];
	let previousRecord: DirectiveRecordBuilder | undefined;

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
		const { commentStart, record } = parseDirectiveLineRecord(
			line,
			continuationArgs && previousRecord ? undefined : directiveMarkerPositions,
			continuationArgs ? undefined : visitLineArgument
		);
		if (directiveLines && directiveMarkerPositions) {
			directiveLines.push({ commentStart, directiveMarkerPositions });
		}
		if (continuationArgs) continue;

		previousRecord = record && { ...record, sourceLineIndex };
		if (previousRecord) records.push(previousRecord);
	}

	return records;
}

export function parseDirectiveRecords(
	code: readonly string[],
	directiveLines?: RuntimeDirectiveLinePresentation[],
	visitArgument?: (argument: string, row: number, column: number) => void
): readonly ParsedDirectiveRecord[] {
	return buildDirectiveRecords(code, directiveLines, visitArgument);
}

/** Prepares directive records and one set of highlighting positions per physical source line. */
export function prepareRuntimeDirectives(
	code: readonly string[],
	longArguments?: ReadonlyMap<string, string>
): {
	records: readonly ParsedDirectiveRecord[];
	directiveLines: readonly RuntimeDirectiveLinePresentation[];
} {
	const directiveLines: RuntimeDirectiveLinePresentation[] = [];
	const records = buildDirectiveRecords(code, directiveLines);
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

export function serializeDirectiveComment(name: string, args: readonly string[]): string {
	return args.length > 0 ? `; @${name} ${args.join(' ')}` : `; @${name}`;
}

/**
 * Selects matching records with fully resolved arguments and resolves aliases to canonical directive names.
 * Preserves source order, duplicates, and source context without reparsing source.
 * Matches with unchanged names retain the original record.
 */
export function matchRuntimeDirectives(
	records: readonly ParsedDirectiveRecord[],
	definitions: readonly { name: string; aliases?: readonly string[] }[]
): readonly ParsedDirectiveRecord[] {
	const matches: ParsedDirectiveRecord[] = [];
	for (const record of records) {
		const definition = definitions.findLast(
			definition => definition.name === record.name || definition.aliases?.includes(record.name)
		);
		if (!definition || record.args.some(isLongDirectiveArgumentReference)) {
			continue;
		}

		matches.push(definition.name === record.name ? record : { ...record, name: definition.name });
	}
	return matches;
}
