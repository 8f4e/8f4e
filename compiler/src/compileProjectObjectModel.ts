import { withCompilerStage } from '@8f4e/compiler-diagnostics';
import type { CompileOptions, CompileResult, ProjectObjectModel } from '@8f4e/language-spec';
import { composeProgram, type IncludedFunctionsByProjectGroupPath } from '@8f4e/program-composer/internal';
import { compileSubProgram } from '@8f4e/sub-program/internal';
import type { SourceBlockParser } from '@8f4e/tokenizer';

/** Synchronous compiler stage used after asynchronous project dependencies have been resolved. */
export function compileProjectObjectModel(
	project: ProjectObjectModel,
	options: CompileOptions,
	parseBlock?: SourceBlockParser,
	includedFunctionsByProjectPath: IncludedFunctionsByProjectGroupPath = new Map()
): CompileResult {
	const program = withCompilerStage('program composition', () =>
		composeProgram(project, parseBlock, includedFunctionsByProjectPath)
	);
	return compileSubProgram(program, options);
}
