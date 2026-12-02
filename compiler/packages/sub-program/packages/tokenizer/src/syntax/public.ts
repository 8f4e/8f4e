import type { ValidatedAST } from '@8f4e/language-spec';
import { mainTokenizerLoop } from '../mainTokenizerLoop';
import { parseFunctionDocumentation } from '../parseFunctionDocumentation';
import { parseLine as readLine, parseInstructionTokens as readTokens } from '../parseLine';
import { parseProjectConstantNamespacePassLine as readPass } from '../parseProjectConstantNamespacePassLine';
import { parseProjectMemoryInitializerLine as readInitializer } from '../parseProjectMemoryInitializerLine';
import { createASTFromBuilder } from '../sourceBlockASTBuilder';
import { parseMemoryInstructionArgumentsShape as readMemoryShape } from './memoryInstructionParser';
import {
	parseArgument as readArgument,
	classifyIdentifier as readIdentifier,
	parseCompileTimeOperand as readOperand,
	decodeStringLiteral as readString,
} from './parseArgument';
import { classifyEndQuery as readEndQuery } from './parseArgument/classifyEndQuery';
import readConstantExpression from './parseConstantMulDivExpression';
import readLiteralExpression from './parseLiteralMulDivExpression';
import {
	LocatedSyntaxIssue,
	SyntaxErrorCode,
	type SyntaxErrorCodeValue,
	type SyntaxErrorLine,
	SyntaxIssue,
} from './syntaxError';

type SyntaxIssueData = {
	readonly code: SyntaxErrorCodeValue;
	readonly message: string;
	readonly line?: SyntaxErrorLine;
};
type ParseResult<T, TIssue extends SyntaxIssueData> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly issue: TIssue };

/** Pure syntax helpers return failure data; the source-owning caller constructs a diagnostic. */
export type SyntaxResult<T> = ParseResult<T, SyntaxIssueData>;

/** A complete compiler source block always has a block-relative position for syntax failures. */
export type SourceBlockParseResult = ParseResult<ValidatedAST, SyntaxIssueData & { readonly line: SyntaxErrorLine }>;

function capture<T>(operation: () => T): SyntaxResult<T> {
	try {
		return { ok: true, value: operation() };
	} catch (error) {
		if (!(error instanceof SyntaxIssue)) throw error;
		return {
			ok: false,
			issue: { code: error.code, message: error.message, ...(error.line ? { line: error.line } : {}) },
		};
	}
}

function captureSourceBlock(operation: () => ValidatedAST): SourceBlockParseResult {
	try {
		return { ok: true, value: operation() };
	} catch (error) {
		if (!(error instanceof LocatedSyntaxIssue)) throw error;
		return { ok: false, issue: { code: error.code, message: error.message, line: error.line } };
	}
}

/** Supplies document-relative syntax. Callers may reuse the result; its AST is treated as immutable. */
export type SourceBlockParser = (code: readonly string[]) => SourceBlockParseResult;

/** Parses one compiler source block without binding it to a project, group, or include owner. */
export function parseSourceBlock(code: readonly string[]): SourceBlockParseResult {
	return captureSourceBlock(() => {
		const parsedSource = mainTokenizerLoop(code);
		if (!parsedSource.astBuilder) {
			const firstLine = parsedSource.lines[0];
			throw new LocatedSyntaxIssue(SyntaxErrorCode.INVALID_BLOCK_STRUCTURE, 'Expected a compiler source block.', {
				lineNumber: firstLine?.lineNumber ?? 0,
				instruction: firstLine?.instruction,
			});
		}
		const ast = createASTFromBuilder(parsedSource.lines, parsedSource.astBuilder) as ValidatedAST;
		if (ast.type === 'function') {
			const documentation = parseFunctionDocumentation(code, ast);
			return documentation ? { ...ast, documentation } : ast;
		}
		return ast;
	});
}

export const parseLine = (...args: Parameters<typeof readLine>) => capture(() => readLine(...args));
export const parseInstructionTokens = (...args: Parameters<typeof readTokens>) => capture(() => readTokens(...args));
export const parseProjectConstantNamespacePassLine = (...args: Parameters<typeof readPass>) =>
	capture(() => readPass(...args));
export const parseProjectMemoryInitializerLine = (...args: Parameters<typeof readInitializer>) =>
	capture(() => readInitializer(...args));
export const parseMemoryInstructionArgumentsShape = (...args: Parameters<typeof readMemoryShape>) =>
	capture(() => readMemoryShape(...args));
export const parseArgument = (...args: Parameters<typeof readArgument>) => capture(() => readArgument(...args));
export const classifyIdentifier = (...args: Parameters<typeof readIdentifier>) =>
	capture(() => readIdentifier(...args));
export const decodeStringLiteral = (...args: Parameters<typeof readString>) => capture(() => readString(...args));
export const parseCompileTimeOperand = (...args: Parameters<typeof readOperand>) => capture(() => readOperand(...args));
export const parseConstantMulDivExpression = (...args: Parameters<typeof readConstantExpression>) =>
	capture(() => readConstantExpression(...args));
export const parseLiteralMulDivExpression = (...args: Parameters<typeof readLiteralExpression>) =>
	capture(() => readLiteralExpression(...args));

export const classifyEndQuery = (...args: Parameters<typeof readEndQuery>) => capture(() => readEndQuery(...args));
