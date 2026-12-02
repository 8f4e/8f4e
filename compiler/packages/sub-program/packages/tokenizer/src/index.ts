import { syntaxErrorAt } from '@8f4e/compiler-diagnostics';
import type { CompilerASTLine, DiagnosticSource, ValidatedAST } from '@8f4e/language-spec';

export { parseFunctionDocumentationTagLine } from './parseFunctionDocumentation';
export { findInstructionCommentStart } from './parseLine';

import instructionParser from './syntax/instructionParser';
import { parseSourceBlock, type SourceBlockParser } from './syntax/public';

export * from './syntax';

/**
 * Parses a compiler source block and binds the syntax to its current source owner.
 *
 * @param code - Source lines to process.
 * @param source - Source owner attached to the returned AST and any syntax diagnostics.
 * @param parseBlock - Parser supplying validated, document-relative syntax.
 * @returns Validated AST for the source block.
 */
export function compileToAST(
	code: readonly string[],
	source: DiagnosticSource,
	parseBlock: SourceBlockParser = parseSourceBlock
): ValidatedAST {
	const result = parseBlock(code);
	if (result.ok) return bindSource(result.value, source);
	const { issue } = result;
	if (!issue.line) throw new Error('Syntax parser failed without a source position', { cause: issue });
	throw syntaxErrorAt(issue.code, issue.message, source, issue.line);
}

/** Parser-owned syntax stays detached from each compilation's source ownership. */
function bindSource(ast: ValidatedAST, diagnosticSource: DiagnosticSource): ValidatedAST {
	if (diagnosticSource.kind === 'document') return ast;
	const boundLines = new Map(ast.lines.map(line => [line, { ...line, diagnosticSource }]));
	const lines = ast.lines.map(line => boundLines.get(line)!);
	const boundLine = <TLine extends CompilerASTLine>(line: TLine): TLine => boundLines.get(line) as TLine;
	switch (ast.type) {
		case 'module':
			return { ...ast, lines, moduleLine: boundLine(ast.moduleLine) };
		case 'constants':
			return { ...ast, lines, constantsLine: boundLine(ast.constantsLine) };
		case 'function':
			return {
				...ast,
				lines,
				signature: {
					parameters: ast.signature.parameters.map(parameter => ({ ...parameter })),
					returns: [...ast.signature.returns],
				},
				functionLine: boundLine(ast.functionLine),
				functionEndLine: boundLine(ast.functionEndLine),
				...(ast.exportLine ? { exportLine: boundLine(ast.exportLine) } : {}),
				...(ast.importLine ? { importLine: boundLine(ast.importLine) } : {}),
			};
	}
}

export {
	foldArgumentContinuationLines,
	type PreparedSourceLines,
	prepareSourceLines,
	type SourceLine,
} from './sourceLines';
export { instructionParser };
