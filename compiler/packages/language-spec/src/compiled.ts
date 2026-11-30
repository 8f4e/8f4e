import type { FunctionType, WasmTypeValue } from '@8f4e/compiler-wasm-utils';
import type { AssertionSite } from './assertions';
import type { ComposedFunctionAST, ComposedModuleAST, FunctionAST, ValidatedAST, ValidatedFunctionAST } from './ast';
import type { ASTCache } from './cache';
import type { DiagnosticLocation } from './diagnostics';
import type { FunctionImportMetadata, FunctionSignature } from './functionTypes';
import type { MemoryDefaults, MemoryLayoutPlan, MemoryPointerMetadataMap } from './memory';
import type { ProjectMemoryExposuresByGroupPath } from './project';
import type { ReferenceSlotMap } from './referenceSlots';
import type { StackAnalysisResult } from './semantic';

/** The concrete overload selected for a call, also available for generated entry dispatchers. */
export interface ResolvedCall {
	targetFunctionId: string;
	signature: FunctionSignature;
}

export type CompiledStackAnalysisLine = {
	lineNumber: number;
	instruction: string;
	stackAnalysis: StackAnalysisResult;
	/** Zero-based, block-relative source line of each consumed operand's immediate producer, in operand order. */
	consumedOperandProducerLines: number[];
	resolvedCall?: ResolvedCall;
};

/** Source and semantic metadata for a compiled module. */
export interface CompiledModule {
	referenceSlots: ReferenceSlotMap;
	index: number;
	id: string;
	executionEntryName: string;
	ast: ComposedModuleAST;
	stackAnalysis?: CompiledStackAnalysisLine[];
	skipExecutionInCycle?: boolean;
}

export type CompiledModuleLookup = Record<string, CompiledModule>;

/** WebAssembly parameter and result types for a function signature. */
export interface FunctionTypeSignature {
	params: WasmTypeValue[];
	results: WasmTypeValue[];
}

/** Function type signature together with its index in the emitted type section. */
export interface RegisteredFunctionTypeSignature extends FunctionTypeSignature {
	typeIndex: number;
}

/** Registry of WebAssembly function types used while emitting a module. */
export interface FunctionTypeRegistry {
	types: FunctionType[];
	signatures: RegisteredFunctionTypeSignature[];
	baseTypeIndex: number;
}

/** Semantic function symbol, independent of WebAssembly layout. */
export interface FunctionMetadata {
	/** Canonical compiler identity for this concrete function. */
	id: string;
	/** Source-level callable name written by the user. */
	name: string;
	signature: FunctionSignature;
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
	ast: ComposedFunctionAST;
	stackAnalysis?: CompiledStackAnalysisLine[];
}

export type CompiledFunctionLookup = Record<string, CompiledFunction>;

/** Reusable compiler caches returned from a compile operation. */
export interface CompilerCache {
	ast: ASTCache<ValidatedAST>;
}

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
	memoryPlan: MemoryLayoutPlan;
	memoryDefaultsByModuleId: Record<string, MemoryDefaults>;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
	projectMemoryExposuresByGroupPath: ProjectMemoryExposuresByGroupPath;
	/** Use these limits to allocate the module's shared memory in a host. */
	memoryImportLimits: WasmMemoryImportLimits;
	/** Unrounded footprint of the memory plan, in bytes. */
	requiredMemoryBytes: number;
	cache: CompilerCache;
};

/** Source origin for blocks expanded from built-in or external includes. */
export interface IncludedSourceMetadata {
	kind: 'include';
	includeId: string;
	symbolName: string;
}

/** Source origin metadata carried with source blocks. */
export type SourceMetadata = IncludedSourceMetadata;
