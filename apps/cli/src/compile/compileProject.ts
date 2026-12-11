import type { CompileOptions, ProjectObjectModel } from '@8f4e/language-spec';
import type { CompileProjectOptions, CompileProjectResult } from '../shared/types';
import compileProjectModules from './compileProjectModules';

export async function compileProject(
	project: ProjectObjectModel,
	options: CompileProjectOptions = {}
): Promise<CompileProjectResult> {
	const includeModules = options.includeModules ?? true;
	const includeWasm = options.includeWasm ?? true;

	const compilerOptions: CompileOptions = {
		...options.compilerOptions,
		startingMemoryAllocationUnitAddress: options.compilerOptions?.startingMemoryAllocationUnitAddress ?? 0,
	};

	const moduleResult = await compileProjectModules(project, {
		compilerOptions,
		resolveInclude: options.resolveInclude,
	});
	const compiledWasm = Buffer.from(moduleResult.codeBuffer).toString('base64');

	const outputProject: Record<string, unknown> = { ...project };
	if (includeModules) {
		outputProject.compiledModules = moduleResult.compiledModules;
		outputProject.memoryPlan = moduleResult.memoryPlan;
		outputProject.memoryDefaultsByModuleId = moduleResult.memoryDefaultsByModuleId;
		outputProject.pointerMetadataByModuleId = moduleResult.pointerMetadataByModuleId;
		outputProject.projectMemoryExposuresByGroupPath = moduleResult.projectMemoryExposuresByGroupPath;
		outputProject.projectEntryExposuresByGroupPath = moduleResult.projectEntryExposuresByGroupPath;
	}
	if (includeWasm) {
		outputProject.compiledWasm = compiledWasm;
		if (moduleResult.memoryImportLimits) outputProject.memoryImportLimits = moduleResult.memoryImportLimits;
	}

	return {
		outputProject,
		compilerOptions,
		compiledModules: moduleResult.compiledModules,
		memoryPlan: moduleResult.memoryPlan,
		memoryDefaultsByModuleId: moduleResult.memoryDefaultsByModuleId,
		pointerMetadataByModuleId: moduleResult.pointerMetadataByModuleId,
		projectMemoryExposuresByGroupPath: moduleResult.projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath: moduleResult.projectEntryExposuresByGroupPath,
		compiledFunctions: moduleResult.compiledFunctions,
		compiledWasm,
		memoryImportLimits: moduleResult.memoryImportLimits,
		requiredMemoryBytes: moduleResult.requiredMemoryBytes,
	};
}
