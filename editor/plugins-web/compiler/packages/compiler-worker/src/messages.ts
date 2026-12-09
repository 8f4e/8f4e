import type { CompileResult, CompilerDiagnostic } from '@8f4e/language-spec';
import type { ASTCacheStats } from './astCache';

/** Compile artifacts and live memory returned to the editor by its compiler worker. */
export type CompileAndUpdateMemoryResult = Pick<
	CompileResult,
	| 'assertionSites'
	| 'codeBuffer'
	| 'compiledModules'
	| 'compiledFunctions'
	| 'memoryPlan'
	| 'memoryDefaultsByModuleId'
	| 'projectMemoryExposuresByGroupPath'
	| 'projectEntryExposuresByGroupPath'
	| 'requiredMemoryBytes'
> & {
	memoryRef: WebAssembly.Memory;
	/** Worker-local generation of the shared memory instance, incremented on creation. */
	memoryGeneration: number;
	allocatedMemoryBytes: number;
	astCacheStats: ASTCacheStats;
};

export interface ResolveIncludeRequestMessage {
	type: 'resolveInclude';
	payload: {
		requestId: number;
		includeId: string;
	};
}

export interface ResolveIncludeSuccessMessage {
	type: 'resolveIncludeResult';
	payload: {
		requestId: number;
		source: string | undefined;
	};
}

export interface ResolveIncludeErrorMessage {
	type: 'resolveIncludeResult';
	payload: {
		requestId: number;
		error: CompilerDiagnostic;
	};
}

export type ResolveIncludeResultMessage = ResolveIncludeSuccessMessage | ResolveIncludeErrorMessage;
