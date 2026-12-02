import {
	type CompileOptions,
	type CompileResult,
	createChildProjectGroupPath,
	getProjectGroups,
	type ProjectGroupPath,
	type ProjectIncludeResolver,
	type ProjectObjectModel,
	ROOT_PROJECT_GROUP_PATH,
} from '@8f4e/language-spec';
import type { IncludedFunctionsByProjectGroupPath } from '@8f4e/program-composer/internal';
import {
	parseProjectSource,
	resolveProjectIncludesAsync,
	validateUniqueSiblingGroupNames,
} from '@8f4e/project-preparser';
import type { SourceBlockParser } from '@8f4e/tokenizer';
import { compileProjectObjectModel } from './compileProjectObjectModel';

export { parseSourceBlock, type SourceBlockParseResult, type SourceBlockParser } from '@8f4e/tokenizer';
export { parseProjectSource };

/** Public options for compiling a complete project object model. */
export interface CompileProjectOptions extends CompileOptions {
	resolveInclude?: ProjectIncludeResolver;
	/** Source-relative syntax parser, defaulting to {@link parseSourceBlock}. */
	parseBlock?: SourceBlockParser;
}

/**
 * Resolves include blocks independently for every project unit in the recursive tree.
 * Reusing loaded source text does not deduplicate the resulting functions: each unit receives and compiles its own
 * qualified copies.
 */
async function resolveRecursiveProjectIncludes(
	project: ProjectObjectModel,
	resolveInclude: NonNullable<CompileProjectOptions['resolveInclude']>,
	projectPath: ProjectGroupPath = ROOT_PROJECT_GROUP_PATH,
	result: Map<ProjectGroupPath, Awaited<ReturnType<typeof resolveProjectIncludesAsync>>> = new Map()
): Promise<IncludedFunctionsByProjectGroupPath> {
	const includedFunctions = await resolveProjectIncludesAsync(project.includes, resolveInclude, projectPath);
	if (includedFunctions.length > 0) {
		result.set(projectPath, includedFunctions);
	}
	await Promise.all(
		getProjectGroups(project).map(group =>
			resolveRecursiveProjectIncludes(
				group,
				resolveInclude,
				createChildProjectGroupPath(projectPath, group.name),
				result
			)
		)
	);
	return result;
}

/**
 * Memoizes include source loading across recursive project units.
 * Only the resolver's source-text promise is shared; per-unit include expansion and compilation remain independent.
 */
function createMemoizedIncludeResolver(
	resolveInclude: CompileProjectOptions['resolveInclude']
): NonNullable<CompileProjectOptions['resolveInclude']> {
	const includeSourcePromises = new Map<string, Promise<string | undefined>>();
	return includeId => {
		let source = includeSourcePromises.get(includeId);
		if (!source) {
			source = Promise.resolve(resolveInclude?.(includeId));
			includeSourcePromises.set(includeId, source);
		}
		return source;
	};
}

/** Compiles a canonical project object directly into one complete WebAssembly program. */
export async function compileProject(
	project: ProjectObjectModel,
	options: CompileProjectOptions = {}
): Promise<CompileResult> {
	validateUniqueSiblingGroupNames(project);
	const { resolveInclude, parseBlock, ...compilerOptions } = options;
	const memoizedResolveInclude = createMemoizedIncludeResolver(resolveInclude);
	const includedFunctionsByProjectPath = await resolveRecursiveProjectIncludes(project, memoizedResolveInclude);
	return compileProjectObjectModel(project, compilerOptions, parseBlock, includedFunctionsByProjectPath);
}
