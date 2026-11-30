import type { State } from '@8f4e/editor-state-types';

/** Selects the metadata retained in editor state and associates it with its compiler input revision. */
export function projectCompilerResult(
	{
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
	}: Omit<State['compiler']['result'], 'inputRevision'>,
	inputRevision: number
): State['compiler']['result'] {
	return {
		inputRevision,
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		projectMemoryExposuresByGroupPath,
	};
}
