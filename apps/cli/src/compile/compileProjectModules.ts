import { compileProject } from '@8f4e/compiler';
import type {
	CompiledFunctionLookup,
	CompiledModuleLookup,
	CompileOptions,
	MemoryDefaults,
	MemoryPointerMetadataMap,
	ProjectEntryExposuresByGroupPath,
	ProjectIncludeResolver,
	ProjectMemoryExposuresByGroupPath,
	ProjectObjectModel,
} from '@8f4e/language-spec';
import { resolveStdlibInclude } from '../shared/stdlibResolver';
import type { RuntimeMemoryInfo } from '../shared/types';

interface CompileProjectModulesOptions {
	compilerOptions: CompileOptions;
	resolveInclude?: ProjectIncludeResolver;
}

interface CompileProjectModulesResult extends RuntimeMemoryInfo {
	compiledModules: CompiledModuleLookup;
	compiledFunctions?: CompiledFunctionLookup;
	memoryDefaultsByModuleId: Record<string, MemoryDefaults>;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
	projectMemoryExposuresByGroupPath: ProjectMemoryExposuresByGroupPath;
	projectEntryExposuresByGroupPath: ProjectEntryExposuresByGroupPath;
	compiledWasm: string;
}

function hasCompilableProgramBlocks(project: ProjectObjectModel): boolean {
	return (
		project.execution.some(block => block.type === 'module' || hasCompilableProgramBlocks(block)) ||
		project.constants.length > 0
	);
}

export default async function compileProjectModules(
	project: ProjectObjectModel,
	options: CompileProjectModulesOptions
): Promise<CompileProjectModulesResult> {
	if (!hasCompilableProgramBlocks(project)) {
		return {
			compiledModules: {},
			memoryPlan: { modules: {}, moduleList: [] },
			memoryDefaultsByModuleId: {},
			pointerMetadataByModuleId: {},
			projectMemoryExposuresByGroupPath: {},
			projectEntryExposuresByGroupPath: {},
			compiledWasm: '',
			requiredMemoryBytes: 0,
		};
	}

	const result = await compileProject(project, {
		...options.compilerOptions,
		resolveInclude: options.resolveInclude ?? resolveStdlibInclude,
	});

	return {
		compiledModules: result.compiledModules,
		compiledFunctions: result.compiledFunctions,
		memoryPlan: result.memoryPlan,
		memoryDefaultsByModuleId: result.memoryDefaultsByModuleId,
		pointerMetadataByModuleId: result.pointerMetadataByModuleId,
		projectMemoryExposuresByGroupPath: result.projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath: result.projectEntryExposuresByGroupPath,
		compiledWasm: Buffer.from(result.codeBuffer).toString('base64'),
		memoryImportLimits: result.memoryImportLimits,
		requiredMemoryBytes: result.requiredMemoryBytes,
	};
}
