import type { SourceTokenLocation } from '@8f4e/language-spec';
import { parseInstructionTokens } from './parseLine';
import isComment from './syntax/isComment';
import isInstructionLikeLine from './syntax/isInstructionLikeLine';
import { LocatedSyntaxIssue, SyntaxErrorCode } from './syntax/syntaxError';

export type SourceLine = {
	line: string;
	lineNumber: number;
};

export interface PreparedSourceLines {
	lines: SourceLine[];
	instructionLineBySourceLine: Array<number | undefined>;
	/**
	 * Physical token locations for every token participating in each folded logical line, indexed by the owner row.
	 * Tokens appear in physical row order; continuation markers are included and identified by `isContinuationMarker`.
	 */
	tokenLocationsBySourceLine: Array<readonly SourceTokenLocation[] | undefined>;
}

function isArgumentContinuationCandidate(line: string): boolean {
	return /^\s*-(?=\s|;|$)/.test(line);
}

function createTokenLocations(
	tokens: readonly string[],
	row: number,
	hasContinuationMarker: boolean
): SourceTokenLocation[] {
	return tokens.map((text, tokenIndex) => ({
		text,
		row,
		tokenIndex,
		isContinuationMarker: hasContinuationMarker && tokenIndex === 0,
	}));
}

function foldSourceLines(
	code: readonly string[],
	strict: boolean,
	instructionLineBySourceLine?: Array<number | undefined>,
	tokenLocationsBySourceLine?: Array<SourceTokenLocation[] | undefined>
): SourceLine[] {
	const lines: SourceLine[] = [];
	let previousSourceLine: SourceLine | undefined;
	let previousTokens: string[] | undefined;
	let previousLineHasContinuations = false;

	for (let lineNumber = 0; lineNumber < code.length; lineNumber++) {
		const line = code[lineNumber];
		if (isComment(line) || !isInstructionLikeLine(line)) {
			continue;
		}

		if (!isArgumentContinuationCandidate(line)) {
			const sourceLine = { line, lineNumber };
			lines.push(sourceLine);
			if (instructionLineBySourceLine) instructionLineBySourceLine[lineNumber] = lineNumber;
			if (tokenLocationsBySourceLine) {
				try {
					previousTokens = parseInstructionTokens(line, lineNumber);
					tokenLocationsBySourceLine[lineNumber] = createTokenLocations(previousTokens, lineNumber, false);
				} catch {
					previousTokens = undefined;
					tokenLocationsBySourceLine[lineNumber] = undefined;
				}
			} else {
				previousTokens = undefined;
			}
			previousSourceLine = sourceLine;
			previousLineHasContinuations = false;
			continue;
		}

		let tokens: string[];
		try {
			tokens = parseInstructionTokens(line, lineNumber);
		} catch (error) {
			if (strict) throw error;
			continue;
		}

		const instruction = '-';
		if (!previousSourceLine) {
			if (strict) {
				throw new LocatedSyntaxIssue(SyntaxErrorCode.INVALID_ARGUMENT, 'Argument continuation has no instruction.', {
					lineNumber,
					instruction,
				});
			}
			continue;
		}

		if (tokens.length < 2) {
			if (strict) {
				throw new LocatedSyntaxIssue(SyntaxErrorCode.MISSING_ARGUMENT, 'Missing argument for continuation.', {
					lineNumber,
					instruction,
				});
			}
			continue;
		}

		if (!previousLineHasContinuations) {
			if (!previousTokens) {
				try {
					previousTokens = parseInstructionTokens(previousSourceLine.line, previousSourceLine.lineNumber);
				} catch (error) {
					if (strict) throw error;
					continue;
				}
			}
			previousSourceLine.line = previousTokens.join(' ');
			previousLineHasContinuations = true;
			if (tokenLocationsBySourceLine && !tokenLocationsBySourceLine[previousSourceLine.lineNumber]) {
				tokenLocationsBySourceLine[previousSourceLine.lineNumber] = createTokenLocations(
					previousTokens,
					previousSourceLine.lineNumber,
					false
				);
			}
		}
		previousSourceLine.line = `${previousSourceLine.line} ${tokens.slice(1).join(' ')}`;
		if (instructionLineBySourceLine) instructionLineBySourceLine[lineNumber] = previousSourceLine.lineNumber;
		if (tokenLocationsBySourceLine) {
			const locations = tokenLocationsBySourceLine[previousSourceLine.lineNumber];
			if (locations) {
				locations.push(...createTokenLocations(tokens, lineNumber, true));
			}
		}
	}

	return lines;
}

/**
 * Prepares editor source rows and maps each continuation row to its owning instruction.
 * Invalid or incomplete continuation rows are ignored without invalidating unrelated instructions.
 *
 * @param code - Physical source lines to prepare.
 * @returns Folded logical lines, physical-row ownership, and per-token physical origins.
 */
export function prepareSourceLines(code: readonly string[]): PreparedSourceLines {
	const instructionLineBySourceLine = Array<number | undefined>(code.length).fill(undefined);
	const tokenLocationsBySourceLine: Array<SourceTokenLocation[] | undefined> = Array(code.length).fill(undefined);
	return {
		lines: foldSourceLines(code, false, instructionLineBySourceLine, tokenLocationsBySourceLine),
		instructionLineBySourceLine,
		tokenLocationsBySourceLine,
	};
}

/**
 * Removes comments and folds argument-continuation lines, preserving compiler diagnostics for invalid syntax.
 *
 * @param code - Source lines to process.
 * @returns Logical source lines after comments and continuations are processed.
 */
export function foldArgumentContinuationLines(code: readonly string[]): SourceLine[] {
	return foldSourceLines(code, true);
}
