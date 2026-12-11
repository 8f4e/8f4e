import type { Argument, CompilerASTLine } from '@8f4e/language-spec';
import { parseArgument } from './syntax/parseArgument';
import { parseCallableTarget } from './syntax/parseCallableTarget';
import { LocatedSyntaxIssue, SyntaxErrorCode, SyntaxIssue } from './syntax/syntaxError';
import validateInstructionArguments from './syntax/validateInstructionArguments';

/** Scans one line, collecting tokens when called by the strict parser. */
function scanInstruction(line: string, tokens?: string[]): number {
	let i = 0;
	while (i < line.length) {
		if (/\s/.test(line[i])) {
			i++;
			continue;
		}

		if (line[i] === ';') return i;

		const start = i;
		if (line[i] === '"') {
			i++;
			while (i < line.length && line[i] !== '"') {
				i += line[i] === '\\' ? 2 : 1;
			}
			if (i >= line.length) {
				if (tokens) {
					throw new SyntaxIssue(SyntaxErrorCode.INVALID_STRING_LITERAL, 'Unterminated string literal');
				}
				return -1;
			}
			i++;
		} else {
			while (i < line.length && !/\s/.test(line[i]) && line[i] !== ';') {
				i++;
			}
		}

		tokens?.push(line.slice(start, i));
	}

	return -1;
}

/** Returns the first unquoted semicolon, or -1. Incomplete strings have no comment. */
export function findInstructionCommentStart(line: string): number {
	const firstSemicolon = line.indexOf(';');
	if (firstSemicolon === -1) return -1;
	const firstQuote = line.indexOf('"');
	return firstQuote === -1 || firstQuote > firstSemicolon ? firstSemicolon : scanInstruction(line);
}

function tokenizeInstruction(line: string): string[] {
	const tokens: string[] = [];
	scanInstruction(line, tokens);
	return tokens;
}

/** Recreates a syntax error with source line metadata from the parser context. */
export function withSyntaxLine(error: SyntaxIssue, lineNumber: number, instruction?: string): LocatedSyntaxIssue {
	return new LocatedSyntaxIssue(error.code, error.message, {
		lineNumber,
		instruction,
	});
}

export interface ParsedInstructionSourceLine {
	instruction: string;
	arguments: Argument[];
}

/** Parses instruction tokens and arguments without classifying the instruction's source domain. */
export function parseInstructionSourceLine(line: string, lineNumber: number): ParsedInstructionSourceLine {
	let instruction: string | undefined;
	try {
		const tokens = tokenizeInstruction(line);
		const [first = '', ...args] = tokens;
		instruction = first;
		const parsedArguments = args.map(parseArgument);
		if (instruction === 'fn&' && parsedArguments[2]) parsedArguments[2] = parseCallableTarget(parsedArguments[2]);
		return {
			instruction,
			arguments: parsedArguments,
		};
	} catch (error) {
		if (error instanceof SyntaxIssue) {
			throw withSyntaxLine(error, lineNumber, instruction);
		}
		throw error;
	}
}

/**
 * Tokenizes a physical line and attaches line metadata to tokenizer-level syntax errors.
 *
 * @param line - Source AST line being processed.
 * @param lineNumber - One-based source line number for diagnostics.
 * @returns Instruction tokens parsed from the physical source line.
 */
export function parseInstructionTokens(line: string, lineNumber: number): string[] {
	try {
		return tokenizeInstruction(line);
	} catch (error) {
		if (error instanceof SyntaxIssue) {
			throw withSyntaxLine(error, lineNumber);
		}
		throw error;
	}
}

/**
 * Parses and syntax-validates one logical source line into an AST line.
 *
 * @param line - Source AST line being processed.
 * @param lineNumber - One-based source line number for diagnostics.
 * @returns Parsed compiler AST line.
 */
export function parseLine(line: string, lineNumber: number): CompilerASTLine {
	const parsed = parseInstructionSourceLine(line, lineNumber);
	try {
		validateInstructionArguments(parsed.instruction, parsed.arguments);
		const parsedLine = {
			lineNumber,
			diagnosticSource: { kind: 'document' } as const,
			...parsed,
		} as CompilerASTLine;

		return parsedLine;
	} catch (error) {
		if (error instanceof SyntaxIssue) {
			throw withSyntaxLine(error, lineNumber, parsed.instruction);
		}
		throw error;
	}
}
