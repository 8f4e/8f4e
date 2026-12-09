import { syntaxErrorAt } from '@8f4e/compiler-diagnostics';
import type {
	CompilerASTLine,
	DiagnosticSource,
	ProjectBlock,
	ProjectGroupPath,
	SourceMetadata,
	ValidatedAST,
} from '@8f4e/language-spec';
import type { SourceBlockParser } from '@8f4e/tokenizer';
import type { CompilerDerivedSource } from './types';

type CompilerSource = {
	code: readonly string[];
	diagnosticSource: Extract<DiagnosticSource, { kind: 'block' | 'include' }>;
	projectBlockId: number;
	source?: SourceMetadata;
};

/** Bind current ownership without modifying the parser's reusable, immutable syntax. */
function bindSource(ast: ValidatedAST, source: CompilerSource): ValidatedAST {
	const metadata = {
		projectBlockId: source.projectBlockId,
		...(source.source !== undefined ? { source: source.source } : {}),
	};
	const boundLines = new Map<CompilerASTLine, CompilerASTLine>();
	const lines = ast.lines.map(line => {
		const bound = { ...line, diagnosticSource: source.diagnosticSource };
		boundLines.set(line, bound);
		return bound;
	});
	const boundLine = <TLine extends CompilerASTLine>(line: TLine): TLine => boundLines.get(line) as TLine;
	switch (ast.type) {
		case 'module':
			return { ...ast, ...metadata, lines, moduleLine: boundLine(ast.moduleLine) };
		case 'constants':
			return { ...ast, ...metadata, lines, constantsLine: boundLine(ast.constantsLine) };
		case 'signature':
			return {
				...ast,
				...metadata,
				lines,
				signatureLine: boundLine(ast.signatureLine),
				signatureEndLine: boundLine(ast.signatureEndLine),
			};
		case 'function':
			return {
				...ast,
				...metadata,
				lines,
				functionLine: boundLine(ast.functionLine),
				functionEndLine: boundLine(ast.functionEndLine),
				...(ast.exportLine ? { exportLine: boundLine(ast.exportLine) } : {}),
				...(ast.importLine ? { importLine: boundLine(ast.importLine) } : {}),
			};
	}
}

/** Parses one compiler source block and binds its project or include ownership. */
export function compileSourceToAST<TAst extends ValidatedAST>(
	source: CompilerSource,
	parseBlock: SourceBlockParser
): TAst {
	const result = parseBlock(source.code);
	if (result.ok) return bindSource(result.value, source) as TAst;
	const { issue } = result;
	throw syntaxErrorAt(issue.code, issue.message, source.diagnosticSource, issue.line);
}

/** Creates a source block with diagnostics scoped to its owning canonical project-group path. */
export function createCompilerSource(
	source: CompilerDerivedSource | ProjectBlock,
	projectPath: ProjectGroupPath
): CompilerSource {
	return {
		code: source.code,
		diagnosticSource:
			'source' in source
				? {
						...source.source,
						projectGroupPath: projectPath,
						includeSite: { projectBlockId: source.projectBlockId, lineNumber: source.includeLineNumber },
					}
				: {
						kind: 'block',
						projectBlockId: source.id,
						projectGroupPath: projectPath,
					},
		...('id' in source ? { projectBlockId: source.id } : { projectBlockId: source.projectBlockId }),
		...('source' in source ? { source: source.source } : {}),
	};
}
