import type {
	CompiledFunctionLookup,
	CompiledModuleLookup,
	CompileOptions,
	DocumentBlockType,
	MemoryDefaults,
	MemoryLayoutPlan,
	MemoryPointerMetadataMap,
	ProjectEntryExposuresByGroupPath,
	ProjectIncludeResolver,
	ProjectMemoryExposuresByGroupPath,
	WasmMemoryImportLimits,
} from '@8f4e/language-spec';

export interface CompileProjectOptions {
	compilerOptions?: Partial<CompileOptions>;
	includeModules?: boolean;
	includeWasm?: boolean;
	includeFunctions?: boolean;
	resolveInclude?: ProjectIncludeResolver;
}

export interface CompileProjectResult extends RuntimeMemoryInfo {
	outputProject: Record<string, unknown>;
	compilerOptions?: CompileOptions;
	compiledModules: CompiledModuleLookup;
	memoryDefaultsByModuleId: Record<string, MemoryDefaults>;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
	projectMemoryExposuresByGroupPath: ProjectMemoryExposuresByGroupPath;
	projectEntryExposuresByGroupPath: ProjectEntryExposuresByGroupPath;
	compiledFunctions?: CompiledFunctionLookup;
	compiledWasm: string;
}

/** Compiler memory layout exported alongside a WebAssembly binary for standalone hosts. */
export interface RuntimeMemoryInfo {
	requiredMemoryBytes: number;
	/** Absent when no Wasm binary was emitted. */
	memoryImportLimits?: WasmMemoryImportLimits;
	memoryPlan: MemoryLayoutPlan;
}

export type BlockTypeValue = DocumentBlockType | 'unknown';
