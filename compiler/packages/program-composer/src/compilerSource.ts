import type {
	DiagnosticSource,
	ProjectBlock,
	ProjectGroupPath,
	SourceMetadata,
	ValidatedAST,
} from '@8f4e/language-spec';
import { compileToAST, type SourceBlockParser } from '@8f4e/tokenizer';
import type { CompilerDerivedSource } from './types';

type CompilerSource = {
	code: string[];
	diagnosticSource: DiagnosticSource;
	projectBlockId: number;
	source?: SourceMetadata;
};

function attachSourceMetadataToAst<TAst extends ValidatedAST>(ast: TAst, source: CompilerSource): TAst {
	return {
		...ast,
		projectBlockId: source.projectBlockId,
		...(source.source !== undefined ? { source: source.source } : {}),
	} as TAst;
}

/** Parses one compiler source block and attaches its project diagnostic metadata. */
export function compileSourceToAST<TAst extends ValidatedAST>(
	source: CompilerSource,
	parseBlock: SourceBlockParser
): TAst {
	const ast = compileToAST(source.code, source.diagnosticSource, parseBlock) as TAst;
	return attachSourceMetadataToAst(ast, source);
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
