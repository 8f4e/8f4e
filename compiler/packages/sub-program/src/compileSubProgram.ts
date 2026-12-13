import { getError, reservedRootEntryError, withCompilerStage } from '@8f4e/compiler-diagnostics';
import { resolveConstants } from '@8f4e/constant-resolver';
import { inlineFunctions } from '@8f4e/function-inliner';
import type {
	CompiledFunction,
	CompiledModule,
	CompileOptions,
	CompileResult,
	ComposedEntry,
	FunctionMetadata,
	FunctionMetadataLookup,
	FunctionRegistry,
	MemoryLayoutPlan,
	ProjectEntryExposuresByGroupPath,
	ProjectMemoryExposuresByGroupPath,
} from '@8f4e/language-spec';
import { ALLOCATION_UNIT_BYTE_SIZE, createFunctionId, ErrorCode, INIT_DEFAULTS_EXPORT_NAME } from '@8f4e/language-spec';
import { resolveMemoryDefaults } from '@8f4e/memory-default-resolver';
import { planSubProgramMemoryLayout } from '@8f4e/memory-planner';
import { resolveMemoryReferences } from '@8f4e/memory-reference-resolver';
import type { ComposedProgram } from '@8f4e/program-composer/internal';
import { resolveSemanticReferences } from '@8f4e/semantic-reference-resolver';
import { analyzeStack } from '@8f4e/stack-analyzer';
import { emitWasmProgram } from '@8f4e/wasm-codegen';
import { lowerToWasmIR } from '@8f4e/wasm-ir-lowering';
import { pruneWasmIR } from '@8f4e/wasm-ir-pruner';
import { simplifyWasmLocals } from '@8f4e/wasm-ir-simplifier';
import { planAssertions } from './assertions';
import { resolveCallableTargets } from './resolveCallableTargets';
import { registerFunctions } from './semantic/buildNamespace';
import { validateCallableSignature } from './semantic/validateCallableSignature';
import { validateModuleMemoryReferences } from './semantic/validateModuleMemoryReferences';

const DEFAULT_STARTING_MEMORY_ALLOCATION_UNIT_ADDRESS = 1;

/** Built-in WebAssembly export names that project entries and user functions cannot reuse. */
const RESERVED_EXPORT_NAMES: readonly string[] = [INIT_DEFAULTS_EXPORT_NAME];

/** Validates exported entries and collects the names unavailable to exported user functions. */
function collectReservedExportNames(entries: readonly ComposedEntry[]): string[] {
	const names = [...RESERVED_EXPORT_NAMES];
	for (const { exportName } of entries) {
		if (exportName === undefined) continue;
		if (RESERVED_EXPORT_NAMES.includes(exportName)) {
			throw reservedRootEntryError(exportName);
		}
		names.push(exportName);
	}
	return names;
}

function resolveProjectMemoryExposures(
	program: ComposedProgram,
	memoryPlan: MemoryLayoutPlan
): ProjectMemoryExposuresByGroupPath {
	const result: ProjectMemoryExposuresByGroupPath = Object.create(null);
	for (const { targetMemoryId, ...exposure } of program.memoryExposures) {
		const targetMemory = memoryPlan.modules[exposure.targetModuleId]?.memory[targetMemoryId];
		if (!targetMemory) {
			throw getError(ErrorCode.INVALID_PROJECT_MEMORY_EXPOSURE_TARGET, exposure, {
				details: {
					projectGroupPath: exposure.groupPath,
					projectMemoryExposureName: exposure.name,
					targetModuleId: exposure.targetModuleId,
					targetMemoryId,
				},
			});
		}
		(result[exposure.groupPath] ??= []).push({
			...exposure,
			targetMemory,
		});
	}
	return result;
}

/** Creates synthetic metadata for generated entry dispatcher functions. */
function createEntryFunctionMetadata(entryNames: readonly string[]): FunctionRegistry {
	const byId: FunctionMetadataLookup = {};
	const arityByName: FunctionRegistry['arityByName'] = Object.create(null);

	entryNames.forEach(entryName => {
		const parameters: FunctionMetadata['signature']['parameters'] = [];
		const metadata: FunctionMetadata = {
			id: createFunctionId(entryName, []),
			name: entryName,
			signature: { parameters, returns: [] },
		};
		byId[metadata.id] = metadata;
		arityByName[entryName] = parameters.length;
	});

	return { byId, arityByName };
}

/** Merges function registries while preserving source-name arity metadata. */
function mergeFunctionRegistries(...registries: FunctionRegistry[]): FunctionRegistry {
	const byId: FunctionMetadataLookup = {};
	const arityByName: FunctionRegistry['arityByName'] = Object.create(null);

	for (const registry of registries) {
		Object.assign(byId, registry.byId);
		Object.assign(arityByName, registry.arityByName);
	}

	return { byId, arityByName };
}

/**
 * Compiles one composed program into emission-ready module, function, memory, and data-segment artifacts.
 *
 * @param program - Parsed and recursively composed program to compile.
 * @param options - Compiler options for this compilation pass.
 * @returns The compiled sub-program artifacts.
 */
export function compileSubProgram(program: ComposedProgram, options: CompileOptions): CompileResult {
	const { entries } = program;
	withCompilerStage('signature validation', () => {
		for (const signature of new Set(program.signatures.values())) validateCallableSignature(signature);
	});
	const reservedExportNames = withCompilerStage('entry export validation', () => collectReservedExportNames(entries));
	const entryNames = entries.map(entry => entry.id);
	const entryFunctionMetadata = createEntryFunctionMetadata(entryNames);
	const registration = withCompilerStage('function registration', () =>
		registerFunctions(program.ast.functions, {
			reservedFunctionIds: entryNames,
			reservedExportNames,
		})
	);
	const subProgramAst = { ...program.ast, functions: registration.declarations.map(({ ast }) => ast) };
	const functionRegistry = mergeFunctionRegistries(entryFunctionMetadata, registration.registry);
	const callableBindings = withCompilerStage('callable bindings', () =>
		resolveCallableTargets(program, functionRegistry)
	);
	withCompilerStage('module memory reference validation', () =>
		validateModuleMemoryReferences(subProgramAst.modules, program.memoryAliases)
	);
	const constantResolution = withCompilerStage('constant resolution', () =>
		resolveConstants({
			ast: subProgramAst,
			projectConstantNamespaceScopes: program.projectConstantNamespaceScopes,
		})
	);

	const memoryPlan = withCompilerStage('memory planning', () =>
		planSubProgramMemoryLayout({
			modules: subProgramAst.modules,
			constantReferences: constantResolution.references,
			startingByteAddress:
				(options.startingMemoryAllocationUnitAddress ?? DEFAULT_STARTING_MEMORY_ALLOCATION_UNIT_ADDRESS) *
				ALLOCATION_UNIT_BYTE_SIZE,
		})
	);
	const projectMemoryExposuresByGroupPath = withCompilerStage('project exposures', () =>
		resolveProjectMemoryExposures(program, memoryPlan)
	);
	const memoryReferenceResolution = withCompilerStage('memory references', () =>
		resolveMemoryReferences({
			ast: subProgramAst,
			memoryPlan,
			memoryAliases: program.memoryAliases,
			projectMemoryInitializerScopes: program.projectMemoryInitializerScopes,
			constantReferences: constantResolution.references,
		})
	);
	const { pointerMetadataByModuleId } = memoryReferenceResolution.references;
	const memoryDefaultsByModuleId = withCompilerStage('memory defaults', () =>
		resolveMemoryDefaults({
			memoryPlan,
			memoryReferences: memoryReferenceResolution.references,
		})
	);

	const semanticReferences = withCompilerStage('semantic references', () =>
		resolveSemanticReferences({
			callableBindings,
			ast: subProgramAst,
			registeredFunctions: registration.declarations,
			memoryPlan,
			memoryAliases: program.memoryAliases,
			pointerMetadataByModuleId,
			constantReferences: constantResolution.references,
			memoryReferences: memoryReferenceResolution.references,
			functions: functionRegistry,
		})
	).references;
	const stackReport = withCompilerStage('stack analysis', () =>
		analyzeStack({
			semanticReferences,
			memoryPlan,
			pointerMetadataByModuleId,
			functions: functionRegistry,
			includeStackAnalysis: Boolean(options.includeStackAnalysis),
		})
	);
	const assertionPlan = options.enableAssertions
		? withCompilerStage('assertion planning', () => planAssertions(semanticReferences, stackReport))
		: undefined;
	const requiredMemoryBytes = memoryPlan.moduleList.reduce(
		(maximum, module) => Math.max(maximum, module.byteAddress + module.allocatedByteLength),
		0
	);
	const lowered = withCompilerStage('Wasm lowering', () =>
		lowerToWasmIR({
			references: semanticReferences,
			stackReport,
			entries,
			memoryPlan,
			memoryDefaultsByModuleId,
			requiredMemoryBytes,
			enableMemoryGuards: options.enableMemoryGuards ?? true,
			assertionCalls: assertionPlan?.calls,
			assertionImports: assertionPlan?.imports,
		})
	);
	const pruneFunctions = options.enableWasmPruning !== false;
	const pruned = pruneFunctions ? withCompilerStage('Wasm pruning', () => pruneWasmIR(lowered)) : lowered;
	const wasmIR =
		options.enableFunctionInlining === false
			? pruned
			: withCompilerStage('function inlining', () =>
					inlineFunctions(pruned, { ...options.functionInlining, pruneFunctions })
				);
	const simplified = options.enableWasmLocalSimplification
		? withCompilerStage('local simplification', () => simplifyWasmLocals(wasmIR))
		: wasmIR;
	const codeBuffer = withCompilerStage('Wasm emission', () => emitWasmProgram(simplified));
	const { minPages, maxPages } = simplified.memory;
	const compiledFunctions = Object.fromEntries(
		Object.entries(semanticReferences.functions).map(([id, { ast, metadata }]) => {
			const functionResult: CompiledFunction = {
				...metadata,
				ast,
				...(options.includeStackAnalysis ? { stackAnalysis: stackReport.functions[id].stackAnalysis } : {}),
			};
			return [id, functionResult];
		})
	);
	const compiledModules = Object.fromEntries(
		Object.values(semanticReferences.modules).map(({ ast, referenceSlots, skipExecutionInCycle }, index) => {
			const module: CompiledModule = {
				...(callableBindings.has(ast.id) ? { callableBindings: callableBindings.get(ast.id) } : {}),
				referenceSlots,
				id: ast.id,
				executionEntryName: ast.executionEntryName,
				ast,
				index,
				...(skipExecutionInCycle ? { skipExecutionInCycle: true } : {}),
				...(options.includeStackAnalysis ? { stackAnalysis: stackReport.modules[ast.id].stackAnalysis } : {}),
			};
			return [ast.id, module];
		})
	);
	const projectEntryExposuresByGroupPath: ProjectEntryExposuresByGroupPath = Object.create(null);
	for (const exposure of program.entryExposures) {
		projectEntryExposuresByGroupPath[exposure.groupPath] = [
			...(projectEntryExposuresByGroupPath[exposure.groupPath] ?? []),
			exposure,
		];
	}
	return {
		projectEntryExposuresByGroupPath,
		codeBuffer,
		...(assertionPlan ? { assertionSites: assertionPlan.sites } : {}),
		compiledModules,
		compiledFunctions,
		memoryPlan,
		memoryDefaultsByModuleId,
		pointerMetadataByModuleId,
		projectMemoryExposuresByGroupPath,
		memoryImportLimits: { minPages, maxPages },
		requiredMemoryBytes,
	};
}
