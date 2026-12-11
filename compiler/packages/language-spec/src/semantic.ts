import type {
	ArgumentCompileTimeExpression,
	ArgumentIdentifier,
	ArgumentLiteral,
	ArgumentStringLiteral,
	MemoryPointerIdentifier,
} from './arguments';
import type { AssertionCodegenSite } from './assertions';
import type {
	ArrayMemoryDeclarationLine,
	AssertEqualLine,
	CallLine,
	CompilerASTLine,
	DefaultLine,
	InlineOperandLine,
	LocalSetLine,
	LoopLine,
	MapLine,
	MemoryCopyLine,
	PushLine,
} from './ast';
import type { FunctionMetadata, FunctionRegistry } from './compiled';
import type { FunctionValueType } from './functionTypes';
import type { CodegenInstructionName, CompilerSourceCompilationMode } from './instructions';
import type {
	ArrayDeclarationInstruction,
	MemoryLayoutPlan,
	MemoryPointerMetadataMap,
	PlannedMemoryModule,
	PointeeBaseType,
	ResolvedMemoryDeclaration,
} from './memory';
import type { ProjectMemoryAliasLookup } from './project';
import type { ReferenceSlotMap, ResolvedReferenceSlot } from './referenceSlots';
import type { WasmIRInstruction } from './wasmIR';

/** Proven byte range associated with an address expression or memory boundary. */
export interface MemoryAddressRange {
	readonly source: 'memory-start' | 'memory-end' | 'module-start' | 'module-end' | 'module-nth-memory-start';
	readonly byteAddress: number;
	readonly safeByteLength: number;
	readonly moduleId?: string;
	readonly memoryId?: number;
}

/** Compiler metadata carried alongside values known to represent memory addresses. */
export interface AddressMetadata {
	/**
	 * Proven safe byte range for memory operations at this exact value.
	 * Pointer arithmetic may shrink or remove this range when the compiler can no
	 * longer prove the current address is safe.
	 */
	readonly safeRange?: MemoryAddressRange;
	/**
	 * Broader range this address is allowed to clamp back into.
	 * This does not prove the current value is safe; it preserves the original
	 * allocation/module range so `clampAddress` can recover a safe address after
	 * pointer arithmetic moves outside `safeRange`.
	 */
	readonly clampRange?: MemoryAddressRange;
	/** Proven access width after an explicit address clamp. */
	readonly safeAccessByteWidth?: number;
}

export type Const = {
	value: number;
	isInteger: boolean;
	isFloat64?: boolean;
	/** Address metadata when this constant value is an address. */
	address?: AddressMetadata;
};

export type ResolvedArgumentLiteral = ArgumentLiteral & {
	/** Address metadata when semantic reference resolution resolves this literal from an address expression. */
	address?: AddressMetadata;
};

/** Scalar local value facts, independent of WebAssembly storage. */
export interface ScalarLocalMetadata {
	isInteger: boolean;
	isFloat64?: boolean;
	pointeeBaseType?: undefined;
}

/** Pointer local value facts, independent of WebAssembly storage. */
export interface PointerLocalMetadata {
	isInteger: true;
	isFloat64?: false;
	pointeeBaseType: PointeeBaseType;
	pointerDepth: number;
	pointeeElementCount?: number;
}

export type LocalValueMetadata = ScalarLocalMetadata | PointerLocalMetadata;
export type LocalMap = Record<string, LocalValueMetadata>;

/** One resolved source declaration; its identity remains stable across later stages. */
export interface SourceLocalBinding {
	id: number;
	name: string;
	type: FunctionValueType;
}

/** Mutable namespace state available while compiling modules, constants, and functions. */
export interface Namespace {
	moduleName: string | undefined;
	functions?: FunctionRegistry;
}

export type CompilationMode = CompilerSourceCompilationMode;

/** Mutable state used by semantic compiler passes. */
export interface CompilationContext extends BlockState {
	namespace: Namespace;
	locals: LocalMap;
	/** Value facts for source locals in the current straight-line control-flow region. */
	localValueFacts: Partial<Record<number, StackItem>>;
	stack: StackItem[];
	memoryPlan: MemoryLayoutPlan;
	memoryAliases: ProjectMemoryAliasLookup;
	currentPlannedModule?: PlannedMemoryModule;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
	mode: CompilationMode;
	/** Symbol label supplied explicitly to semantic diagnostics. Source ownership belongs to each source line. */
	codeBlockId?: string;
	/** Function identity, signature and effect metadata used by semantic passes. */
	currentFunctionMetadata?: FunctionMetadata;
}

/** Compilation context narrowed to a module body. */
export interface ModuleCompilationContext extends CompilationContext {
	mode: 'module';
}

/** Compilation context narrowed to a function body with function metadata resolved. */
export interface FunctionCompilationContext extends CompilationContext {
	mode: 'function';
	currentFunctionMetadata: FunctionMetadata;
}

export type StackValueType = 'int' | 'float' | 'float64';

/** Pointee type facts for an address. These facts do not include provenance or bounds guarantees. */
export interface PointeeMetadata {
	readonly baseType: PointeeBaseType;
	readonly pointerDepth: number;
}

/** Type and value facts known about one ordinary value on the compiler analysis stack. */
export interface StackValue {
	readonly kind: 'value';
	readonly valueType: StackValueType;
	/** A flag for the div operation to check if the divisor is zero. */
	readonly isNonZero?: boolean;
	/** Exact scalar value at this stack position; integers use signed WebAssembly i32 representation. */
	readonly knownValue?: number;
}

/**
 * Type and value facts known about one address-like integer.
 * `pointsTo` describes how to interpret the address. Bounds metadata or a known
 * value checked against imported memory limits can prove an access safe.
 */
export interface StackAddress {
	readonly kind: 'address';
	readonly valueType: 'int';
	readonly address: AddressMetadata;
	readonly pointsTo?: PointeeMetadata;
	/** A flag for the div operation to check if the divisor is zero. */
	readonly isNonZero?: boolean;
	/** Exact i32 address value; interpret its bits as unsigned for linear-memory bounds checks. */
	readonly knownValue?: number;
}

/** Type and value facts known about one item on the compiler analysis stack. */
export type StackItem = StackValue | StackAddress;

/** A published stack snapshot or a collection of immutable value facts. */
export type Stack = readonly StackItem[];

/** Before-and-after stack analysis captured for a compiled source line. */
export interface StackAnalysisResult {
	readonly stackBefore: Stack;
	readonly stackAfter: Stack;
	readonly consumedOperands: Stack;
	readonly producedStackItems: Stack;
	readonly droppedStackItems?: Stack;
}

export type StackAnalysisNumericValueKind = 'int32' | 'float32' | 'float64';

export interface StackAnalysisMapFact {
	readonly inputKind: StackAnalysisNumericValueKind;
	readonly outputKind: StackAnalysisNumericValueKind;
}

export interface StackAnalysisClampFact {
	readonly accessByteWidth: number;
	readonly range?: MemoryAddressRange;
}

export interface StackAnalysisLineFacts {
	readonly consumedOperands: Stack;
	readonly producedStackItems: Stack;
	readonly droppedStackItems?: Stack;
	readonly stackAnalysis?: StackAnalysisResult;
	/** Proven input address for a dereference through a source local. */
	readonly pointerAddress?: StackItem;
	readonly targetFunctionId?: string;
	readonly numericOperandKind?: StackAnalysisNumericValueKind;
	readonly map?: StackAnalysisMapFact;
	readonly clamp?: StackAnalysisClampFact;
}

export interface ConstantResolutionLineFacts {
	arguments?: CompilerASTLine['arguments'];
}

export interface ConstantResolutionBlockFacts {
	lineFacts: Array<ConstantResolutionLineFacts | undefined>;
}

export interface MemoryReferenceResolutionLineFacts {
	arguments?: CompilerASTLine['arguments'];
}

export interface MemoryReferenceResolutionBlockFacts {
	lineFacts: Array<MemoryReferenceResolutionLineFacts | undefined>;
}

export interface MemoryReferenceResolutionModuleFacts extends MemoryReferenceResolutionBlockFacts {
	referenceSlots: ReferenceSlotMap;
}

export interface MemoryReferenceResolutionReport {
	modules: readonly MemoryReferenceResolutionModuleFacts[];
	constants: readonly MemoryReferenceResolutionBlockFacts[];
	functions: readonly MemoryReferenceResolutionBlockFacts[];
	declarationSourcesByModuleId: Record<string, MemoryReferenceResolutionBlockFacts>;
	pointerMetadataByModuleId: Record<string, MemoryPointerMetadataMap>;
}

/** Mutable state for lowering one resolved body to Wasm IR. */
export interface CodegenContext extends BlockState<CodegenLoopBlockStackFrame> {
	instructions: WasmIRInstruction[];
	locals: LocalValueMetadata[];
	enableMemoryGuards: boolean;
	/** Imported linear-memory size in bytes, including page padding; import minimum and maximum are equal. */
	minimumMemoryBytes: number;
}

export type ResolvedMapValueArgument = ResolvedArgumentLiteral | ArgumentStringLiteral;

export type ResolvedMapLine = Omit<MapLine, 'arguments'> & {
	readonly arguments: readonly [ResolvedMapValueArgument, ResolvedMapValueArgument];
};

export type ResolvedDefaultLine = Omit<DefaultLine, 'arguments'> & {
	readonly arguments: readonly [ResolvedArgumentLiteral];
};

export type ResolvedMemoryCopyLine = Omit<MemoryCopyLine, 'arguments'> & {
	readonly arguments: readonly [ResolvedArgumentLiteral];
};

/** A normalized loop that takes its bound from the preceding push. */
export type RuntimeLoopLine = LoopLine & {
	readonly arguments: readonly [];
	readonly runtimeBound: true;
};

export type ResolvedLoopLine =
	| (Omit<LoopLine, 'arguments'> & {
			readonly arguments: readonly [ResolvedArgumentLiteral];
			readonly runtimeBound?: never;
	  })
	| RuntimeLoopLine;

export type ArrayDeclarationInitializerArgument =
	| ArgumentCompileTimeExpression
	| ArgumentIdentifier
	| ResolvedArgumentLiteral;

export type ArrayDeclarationLine = Omit<ArrayMemoryDeclarationLine, 'instruction' | 'arguments'> & {
	readonly instruction: ArrayDeclarationInstruction;
	readonly arguments: readonly [ArgumentIdentifier, ArgumentLiteral, ...ArrayDeclarationInitializerArgument[]];
};

export type LiteralPushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [ResolvedArgumentLiteral | ArgumentStringLiteral];
};

export type ResolvedMemoryPushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [ArgumentIdentifier];
	resolvedTarget: {
		kind: 'memory';
		memoryItem: ResolvedMemoryDeclaration;
	};
};

export type ResolvedMemoryPointerPushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [MemoryPointerIdentifier];
	resolvedTarget: {
		kind: 'memory-pointer';
		memoryItem: ResolvedMemoryDeclaration;
	};
};

export type ResolvedLocalPushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [ArgumentIdentifier];
	resolvedTarget: {
		kind: 'local';
		binding: SourceLocalBinding;
	};
};

export type ResolvedReferencePushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [MemoryPointerIdentifier];
	resolvedTarget: { kind: 'reference'; slot: ResolvedReferenceSlot };
};

export type ResolvedLocalPointerPushLine = Omit<PushLine, 'arguments'> & {
	readonly arguments: readonly [MemoryPointerIdentifier];
	resolvedTarget: {
		kind: 'local-pointer';
		binding: SourceLocalBinding;
	};
};

export type ResolvedPushLine =
	| ResolvedReferencePushLine
	| ResolvedMemoryPushLine
	| ResolvedMemoryPointerPushLine
	| ResolvedLocalPushLine
	| ResolvedLocalPointerPushLine;

export type CodegenPushLine = LiteralPushLine | ResolvedPushLine;

export type ResolvedLocalSetLine = LocalSetLine & { binding: SourceLocalBinding };

export type SemanticCallLine = Omit<CallLine, 'arguments'> & {
	readonly arguments: readonly [ArgumentIdentifier];
	readonly callTarget:
		| { readonly kind: 'fixed'; readonly function: FunctionMetadata }
		| { readonly kind: 'overload'; readonly arity: number };
};

export type ResolvedInlineOperandLine = Omit<InlineOperandLine, 'arguments'> & {
	readonly arguments: readonly [];
	readonly inlineStoreDestination?: true;
};

export type SemanticAssertEqualLine = AssertEqualLine & {
	expectedPush: CodegenPushLine;
};

export type SemanticReferenceLine<TLine extends CompilerASTLine = CompilerASTLine> = TLine extends InlineOperandLine
	? ResolvedInlineOperandLine
	: TLine extends DefaultLine
		? ResolvedDefaultLine | DefaultLine
		: TLine extends AssertEqualLine
			? SemanticAssertEqualLine
			: TLine extends CallLine
				? SemanticCallLine
				: TLine extends MapLine
					? ResolvedMapLine
					: TLine extends LocalSetLine
						? ResolvedLocalSetLine
						: TLine extends PushLine
							? CodegenPushLine
							: TLine extends LoopLine
								? ResolvedLoopLine
								: TLine extends MemoryCopyLine
									? ResolvedMemoryCopyLine | MemoryCopyLine
									: TLine extends ArrayDeclarationLine
										? ArrayDeclarationLine
										: TLine;

/** Resolved instructions that remain after declaration processing. */
export type ExecutableInstructionLine = Extract<SemanticReferenceLine, { instruction: CodegenInstructionName }>;

export const BlockType = {
	MODULE: 0,
	LOOP: 1,
	CONDITION: 2,
	FUNCTION: 3,
	BLOCK: 4,
	CONSTANTS: 5,
	MAP: 6,
} as const;

export type BlockTypeValue = (typeof BlockType)[keyof typeof BlockType];

/** One key/value row collected from a `map` block. */
export interface MapRow {
	keyValue: number;
	valueValue: number;
	valueIsInteger: boolean;
	valueIsFloat64?: boolean;
}

/** Accumulated state for validating and compiling the current `map` block. */
export interface MapBlockState {
	inputIsInteger: boolean;
	inputIsFloat64: boolean;
	rows: MapRow[];
	defaultValue?: number;
	defaultIsInteger?: boolean;
	defaultIsFloat64?: boolean;
	defaultSet: boolean;
}

/** Common result expectation tracked for every open block frame. */
interface BlockStackFrameBase {
	expectedResultTypes: readonly ('int' | 'float')[];
}

/** Block stack frame for an open module block. */
export interface ModuleBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.MODULE;
}

/** Block stack frame for an open function block. */
export interface FunctionBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.FUNCTION;
}

/** Block stack frame for an open generic `block`. */
export interface GenericBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.BLOCK;
}

/** Block stack frame for an open conditional block. */
export interface ConditionBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.CONDITION;
}

/** Block stack frame for an open constants block. */
export interface ConstantsBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.CONSTANTS;
}

/** Stack-analysis frame for an open loop. */
export interface LoopBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.LOOP;
}

/** Backend loop frame with its generated WebAssembly counter slot. */
export interface CodegenLoopBlockStackFrame extends LoopBlockStackFrame {
	loopCounterIndex: number;
}

/** Block stack frame for an open map block and its accumulated rows. */
export interface MapBlockStackFrame extends BlockStackFrameBase {
	blockType: typeof BlockType.MAP;
	mapState: MapBlockState;
}

export type BlockStackFrame =
	| ModuleBlockStackFrame
	| FunctionBlockStackFrame
	| GenericBlockStackFrame
	| ConditionBlockStackFrame
	| ConstantsBlockStackFrame
	| LoopBlockStackFrame
	| MapBlockStackFrame;

export type BlockStack = BlockStackFrame[];

/** Mutable block tracking shared by analysis and bytecode emission. */
export interface BlockState<TLoop extends LoopBlockStackFrame = LoopBlockStackFrame> {
	blockStack: Array<Exclude<BlockStackFrame, LoopBlockStackFrame> | TLoop>;
	activeLoopBlocks: TLoop[];
	activeMapBlock?: MapBlockStackFrame;
}

export type InstructionCompiler<
	TLine extends CompilerASTLine = CompilerASTLine,
	TContext extends CodegenContext = CodegenContext,
> = (line: TLine, context: TContext, facts: StackAnalysisLineFacts, assertionSite?: AssertionCodegenSite) => TContext;
