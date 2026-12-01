/** Compilation progress and the last accepted compiler result are published independently. */
import type { CompileResult } from '@8f4e/language-spec';

/** Accepted compiler memory used by generic editor views. */
export interface ProgramArtifacts {
	memoryRef: WebAssembly.Memory;
}

export interface Compiler {
	isCompiling: boolean;
	/** Metadata and its source identity are accepted together in one state replacement. */
	result: {
		/** Input revision of this result; null before the first successful compilation. */
		inputRevision: number | null;
		/** Identifies the current worker memory allocation; null before the first successful compilation. */
		memoryGeneration: number | null;
		/** Tracks compiler default writes within the current memory generation, keyed by allocation unit address. */
		memoryDefaultWriteVersions: Record<number, number>;
	} & Pick<
		CompileResult,
		| 'compiledModules'
		| 'compiledFunctions'
		| 'memoryPlan'
		| 'memoryDefaultsByModuleId'
		| 'projectMemoryExposuresByGroupPath'
	>;
}
