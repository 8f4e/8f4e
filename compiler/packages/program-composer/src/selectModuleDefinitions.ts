import type {
	ProjectExecutableBlock,
	ProjectGroupPath,
	ProjectModuleBlock,
	ValidatedModuleAST,
} from '@8f4e/language-spec';
import type { SourceBlockParser } from '@8f4e/tokenizer';
import { compileSourceToAST, createCompilerSource } from './compilerSource';

/** Syntax-checks modules and selects the last definition of each name within one project scope. */
export function selectModuleDefinitions(
	execution: readonly ProjectExecutableBlock[],
	projectPath: ProjectGroupPath,
	parseBlock: SourceBlockParser
): Map<ProjectModuleBlock, ValidatedModuleAST> {
	const lastModuleByName = new Map<string, { module: ProjectModuleBlock; ast: ValidatedModuleAST }>();
	for (const module of execution) {
		if (module.type !== 'module') continue;
		const ast = compileSourceToAST<ValidatedModuleAST>(createCompilerSource(module, projectPath), parseBlock);
		lastModuleByName.set(ast.id, { module, ast });
	}
	return new Map([...lastModuleByName.values()].map(({ module, ast }) => [module, ast]));
}
