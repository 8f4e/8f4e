import type { State } from '@8f4e/editor-state-types';

/** Selects the metadata retained in editor state and associates it with its compiler input revision. */
export function projectCompilerResult(
	{
		memoryGeneration,
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath,
	}: Omit<State['compiler']['result'], 'inputRevision' | 'memoryGeneration'> & { memoryGeneration: number },
	inputRevision: number
): State['compiler']['result'] {
	return {
		inputRevision,
		memoryGeneration,
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
		projectEntryExposuresByGroupPath,
	};
}
