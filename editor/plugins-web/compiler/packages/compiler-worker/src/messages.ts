import type { CompileResult, CompilerDiagnostic } from '@8f4e/language-spec';
import type { ASTCacheStats } from './astCache';
import type { GetOrCreateMemoryResult } from './memoryTypes';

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
	| 'requiredMemoryBytes'
> &
	GetOrCreateMemoryResult & {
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
