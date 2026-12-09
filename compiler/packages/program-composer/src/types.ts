import type {
	CallableBindingLine,
	ComposedConstantsAST,
	ComposedEntry,
	ComposedFunctionAST,
	ComposedModuleAST,
	ComposedSignatureAST,
	DiagnosticSource,
	FunctionSignature,
	IncludedFunctionBindings,
	ProjectConstantNamespaceScope,
	ProjectGroupPath,
	ProjectMemoryAliasLookup,
	ProjectMemoryAliasTarget,
	ProjectMemoryExposure,
	ProjectMemoryInitializerScope,
	ResolvedProjectEntryExposure,
	SourceMetadata,
} from '@8f4e/language-spec';

/** Function source produced by resolving a project's include blocks. */
export type CompilerDerivedSource = {
	code: string[];
	projectBlockId: number;
	includeLineNumber: number;
	source: SourceMetadata;
};

/** Include expansions keyed by the canonical path of the project group that owns them. */
export type IncludedFunctionsByProjectGroupPath = ReadonlyMap<
	ProjectGroupPath,
	readonly (CompilerDerivedSource & { bindings: IncludedFunctionBindings })[]
>;

/** A group memory exposure with its canonical group and backing-module identities. */
export interface ComposedProjectMemoryExposure extends ProjectMemoryExposure, ProjectMemoryAliasTarget {
	readonly diagnosticSource: Extract<DiagnosticSource, { kind: 'block' }>;
	readonly instruction: 'expose';
	groupPath: ProjectGroupPath;
}

/** One globally planned AST assembled from a recursive project tree. */
export interface ComposedProgram {
	entries: ComposedEntry[];
	signatures: Map<string, ComposedSignatureAST>;
	entryAliases: Map<string, Map<string, string>>;
	entryExposures: ResolvedProjectEntryExposure[];
	callableBindings: ComposedCallableBinding[];
	ast: {
		modules: ComposedModuleAST[];
		constants: ComposedConstantsAST[];
		functions: ComposedFunctionAST[];
	};
	memoryExposures: ComposedProjectMemoryExposure[];
	memoryAliases: ProjectMemoryAliasLookup;
	projectConstantNamespaceScopes: ProjectConstantNamespaceScope[];
	projectMemoryInitializerScopes: ProjectMemoryInitializerScope[];
}

/** A module-owned permanent dependency with a scoped target and its expected type. */
export interface ComposedCallableBinding {
	readonly moduleId: string;
	readonly name: string;
	readonly aliasId: string;
	readonly target:
		| { readonly kind: 'symbol'; readonly name: string }
		| { readonly kind: 'entry'; readonly name: string; readonly publicPortId: string };
	readonly signature: FunctionSignature;
	readonly line: CallableBindingLine;
}
