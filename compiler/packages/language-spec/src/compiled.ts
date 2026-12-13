import type { WasmTypeValue } from '@8f4e/compiler-wasm-utils';
import type { AssertionSite } from './assertions';
import type { ComposedFunctionAST, ComposedModuleAST, FunctionAST, ValidatedFunctionAST } from './ast';
import type { DiagnosticLocation } from './diagnostics';
import type { FunctionImportMetadata, FunctionSignature } from './functionTypes';
import type { MemoryDefaults, MemoryLayoutPlan, MemoryPointerMetadataMap } from './memory';
import type { ProjectEntryExposuresByGroupPath, ProjectMemoryExposuresByGroupPath } from './project';
import type { ReferenceSlotMap } from './referenceSlots';
import type { StackAnalysisResult } from './semantic';

/** The concrete overload selected for a call, also available for generated entry dispatchers. */
export interface ResolvedCall {
	readonly targetFunctionId: string;
	readonly signature: FunctionSignature;
}

export type CompiledStackAnalysisLine = {
	readonly lineNumber: number;
	readonly instruction: string;
	readonly stackAnalysis: StackAnalysisResult;
	/** Zero-based, block-relative source line of each consumed operand's immediate producer, in operand order. */
	readonly consumedOperandProducerLines: readonly number[];
	readonly resolvedCall?: ResolvedCall;
};

/** A permanent module-local callable connection, with no allocated memory. */
export interface ResolvedCallableBinding {
	readonly name: string;
	readonly lineNumber: number;
	readonly signature: FunctionSignature;
	readonly targetFunctionId: string;
	/** Visible source endpoint; public entry aliases remain distinct even when they share a dispatcher. */
	readonly connectionId: string;
	readonly targetName: string;
}

/** Source and semantic metadata for a compiled module. */
export interface CompiledModule {
	readonly callableBindings?: readonly ResolvedCallableBinding[];
	referenceSlots: ReferenceSlotMap;
	index: number;
	id: string;
	executionEntryName: string;
	readonly ast: ComposedModuleAST;
	readonly stackAnalysis?: readonly CompiledStackAnalysisLine[];
	skipExecutionInCycle?: boolean;
}

export type CompiledModuleLookup = Record<string, CompiledModule>;

/** WebAssembly parameter and result types for a function signature. */
export interface FunctionTypeSignature {
	readonly params: readonly WasmTypeValue[];
	readonly results: readonly WasmTypeValue[];
}

/** Semantic function symbol, independent of WebAssembly layout. */
export interface FunctionMetadata {
	/** Canonical compiler identity for this concrete function. */
	id: string;
	/** Source-level callable name written by the user. */
	name: string;
	readonly signature: FunctionSignature;
	import?: FunctionImportMetadata;
	exportName?: string;
	isImpure?: boolean;
}

export type FunctionMetadataLookup = Record<string, FunctionMetadata>;

/** Function declaration associated with the metadata produced during namespace registration. */
export interface RegisteredFunction<TFunction extends FunctionAST = ValidatedFunctionAST> {
	ast: TFunction;
	metadata: FunctionMetadata;
}

/** Final declaration and include-local call names applied during program composition. */
export interface IncludedFunctionBindings {
	functionName: string;
	/** An ambiguous call target maps to null; an unbound target has no entry. */
	callTargets: ReadonlyMap<string, string | null>;
	/** File-relative location of the function opener. */
	fileLocation: Extract<DiagnosticLocation, { kind: 'include-file' }>;
}

/** Function metadata indexed by compiler id, plus source-name arity metadata for calls. */
export interface FunctionRegistry {
	byId: FunctionMetadataLookup;
	arityByName: Record<string, number>;
}

/** Source and semantic metadata for a compiled function. */
export interface CompiledFunction extends FunctionMetadata {
	readonly ast: ComposedFunctionAST;
	/** Fixed references declared by this function, keyed by slot name. */
	readonly referenceSlots: ReferenceSlotMap;
	readonly stackAnalysis?: readonly CompiledStackAnalysisLine[];
}

export type CompiledFunctionLookup = Record<string, CompiledFunction>;

/** Page limits encoded in the compiled module's shared memory import. */
export interface WasmMemoryImportLimits {
	readonly minPages: number;
	readonly maxPages: number;
}

export type CompileResult = {
	/** Native assertion sites for this compilation, present only when assertions are enabled. */
	assertionSites?: AssertionSite[];
	codeBuffer: Uint8Array;
	compiledModules: CompiledModuleLookup;
	compiledFunctions?: CompiledFunctionLookup;
	/** Fixed reference targets and group memory exposures share the plan's declaration objects within this result. */
	memoryPlan: MemoryLayoutPlan;
	memoryDefaultsByModuleId: Record<string, MemoryDefaults>;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
	projectMemoryExposuresByGroupPath: ProjectMemoryExposuresByGroupPath;
	projectEntryExposuresByGroupPath: ProjectEntryExposuresByGroupPath;
	/** Use these limits to allocate the module's shared memory in a host. */
	memoryImportLimits: WasmMemoryImportLimits;
	/** Unrounded footprint of the memory plan, in bytes. */
	requiredMemoryBytes: number;
};

/** Source origin for blocks expanded from built-in or external includes. */
export interface IncludedSourceMetadata {
	readonly kind: 'include';
	readonly includeId: string;
	readonly symbolName: string;
}

/** Source origin metadata carried with source blocks. */
export type SourceMetadata = IncludedSourceMetadata;
