import { getError, includeErrorAt, syntaxErrorAt } from '@8f4e/compiler-diagnostics';
import {
	type CallLine,
	type ComposedAST,
	type ComposedEntry,
	createChildProjectGroupPath,
	createProjectModuleId,
	type DiagnosticSource,
	ErrorCode,
	type FunctionLine,
	type IncludedFunctionBindings,
	IncludeErrorCode,
	MAX_FUNCTION_PARAMETERS,
	MAX_FUNCTION_RETURN_VALUES,
	type ProjectGroupPath,
	type ProjectMemoryExposure,
	type ProjectMemoryInitializerLine,
	type ProjectObjectModel,
	type ProjectPassLine,
	ROOT_PROJECT_GROUP_PATH,
	type ValidatedAST,
	type ValidatedConstantsAST,
	type ValidatedFunctionAST,
	type ValidatedSignatureAST,
} from '@8f4e/language-spec';
import { validateProjectCodeBlock } from '@8f4e/project-preparser';
import {
	parseProjectMemoryInitializerLine,
	parseProjectPassLine,
	parseSourceBlock,
	type SourceBlockParser,
} from '@8f4e/tokenizer';
import { appendEntryExposures } from './appendEntryExposures';
import { compileSourceToAST, createCompilerSource } from './compilerSource';
import { qualifyAst } from './qualifyAst';
import { resolveCallableBindings } from './resolveCallableBindings';
import { resolveFunctionPasses } from './resolveFunctionPasses';
import { selectModuleDefinitions } from './selectModuleDefinitions';
import type { ComposedProgram, IncludedFunctionsByProjectGroupPath } from './types';

type BlockDiagnosticSource = Extract<DiagnosticSource, { kind: 'block' }>;

function appendGroupDeclarations(
	code: readonly string[],
	groupPath: ProjectGroupPath,
	parentGroupPath: ProjectGroupPath,
	diagnosticSource: BlockDiagnosticSource,
	program: ComposedProgram
): void {
	const passes: ProjectPassLine[] = [];
	const initializers: ProjectMemoryInitializerLine[] = [];
	const declarations = validateProjectCodeBlock(code, { diagnosticSource, expectedOpener: 'group' });
	for (const { instruction, lineNumber } of declarations) {
		if (instruction === 'expose') continue;
		const sourceLine = code[lineNumber];
		const result =
			instruction === 'pass'
				? parseProjectPassLine(sourceLine, lineNumber)
				: parseProjectMemoryInitializerLine(sourceLine, lineNumber);
		if (!result.ok)
			throw syntaxErrorAt(result.issue.code, result.issue.message, diagnosticSource, {
				lineNumber,
				instruction,
			});
		if (result.value.instruction === 'pass') passes.push({ ...result.value, diagnosticSource });
		else initializers.push({ ...result.value, diagnosticSource });
	}
	if (initializers.length > 0)
		program.projectMemoryInitializerScopes.push({ groupPath, parentGroupPath, initializers });
	if (passes.length > 0) program.projectConstantNamespaceScopes.push({ groupPath, parentGroupPath, passes });
}

function appendMemoryExposureAliases(
	program: ComposedProgram,
	groupPath: ProjectGroupPath,
	exposures: readonly ProjectMemoryExposure[],
	groupTargets: ReadonlySet<string>,
	diagnosticSource: BlockDiagnosticSource
): void {
	if (exposures.length === 0) {
		return;
	}

	const aliases = new Map(program.memoryAliases);
	const groupAliases = new Map(aliases.get(groupPath));

	for (const exposure of exposures) {
		const source = {
			...exposure,
			groupPath,
			diagnosticSource,
			instruction: 'expose' as const,
		};
		const targetModuleId = createProjectModuleId(groupPath, exposure.targetModuleName);
		const targetMemoryId = exposure.targetMemoryName;
		const target = groupTargets.has(exposure.targetModuleName)
			? aliases.get(targetModuleId)?.get(targetMemoryId)
			: { targetModuleId, targetMemoryId };
		if (!target) {
			throw getError(ErrorCode.INVALID_PROJECT_MEMORY_EXPOSURE_TARGET, source, {
				details: {
					projectGroupPath: groupPath,
					projectMemoryExposureName: exposure.name,
					targetModuleId,
					targetMemoryId,
				},
			});
		}
		program.memoryExposures.push({ ...source, ...target });
		groupAliases.set(exposure.name, target);
	}

	aliases.set(groupPath, groupAliases);
	program.memoryAliases = aliases;
}

function renameIncludedFunction(ast: ValidatedFunctionAST, bindings: IncludedFunctionBindings): ValidatedFunctionAST {
	const functionLine: FunctionLine = {
		...ast.functionLine,
		arguments: [{ ...ast.functionLine.arguments[0], value: bindings.functionName }],
	};
	return {
		...ast,
		name: bindings.functionName,
		functionLine,
		lines: ast.lines.map(line => {
			if (line === ast.functionLine) return functionLine;
			if (line.instruction !== 'call') return line;
			const target = line.arguments[0];
			const boundName = bindings.callTargets.get(target.value);
			if (boundName === null || boundName === undefined) {
				const { fileLocation } = bindings;
				const ambiguous = boundName === null;
				throw includeErrorAt(
					ambiguous ? IncludeErrorCode.AMBIGUOUS_CALL_TARGET : IncludeErrorCode.UNBOUND_CALL_TARGET,
					ambiguous
						? `include "${fileLocation.includeId}" call target "${target.value}" is ambiguous because that function name expands to multiple public/internal include names`
						: `call target "${target.value}" is not defined or imported by this include`,
					{ ...fileLocation, lineNumber: fileLocation.lineNumber + line.lineNumber }
				);
			}
			return {
				...line,
				arguments: [{ ...target, value: boundName }, ...line.arguments.slice(1)],
			} as CallLine;
		}),
	};
}

function appendUnit(
	project: ProjectObjectModel,
	projectPath: ProjectGroupPath,
	program: ComposedProgram,
	parseBlock: SourceBlockParser,
	includedFunctionsByProjectPath: IncludedFunctionsByProjectGroupPath
): { entries: Map<string, ComposedEntry>; groupTargets: Set<string> } {
	const entries = new Map<string, ComposedEntry>();
	const ensureEntry = (name: string): ComposedEntry => {
		let entry = entries.get(name);
		if (!entry) {
			entry = {
				id: projectPath ? `${projectPath}/${name}` : name,
				steps: [],
				...(projectPath === ROOT_PROJECT_GROUP_PATH ? { exportName: name } : {}),
			};
			entries.set(name, entry);
			program.entries.push(entry);
		}
		return entry;
	};
	for (const name of project.entries) ensureEntry(name);
	if (projectPath === ROOT_PROJECT_GROUP_PATH) ensureEntry('main');

	const prefix = projectPath === ROOT_PROJECT_GROUP_PATH ? undefined : `${projectPath}/`;
	const qualify = <TAst extends ValidatedAST>(
		ast: TAst,
		codeBlockId = ast.type === 'function' || ast.type === 'signature' ? ast.name : ast.id
	): ComposedAST<TAst> => {
		return {
			...(prefix ? qualifyAst(ast, prefix) : ast),
			sourceIdentity: { projectGroupPath: projectPath, codeBlockId },
		};
	};
	const includedFunctions = includedFunctionsByProjectPath.get(projectPath) ?? [];

	program.ast.constants.push(
		...project.constants.map(constantsBlock =>
			qualify(compileSourceToAST<ValidatedConstantsAST>(createCompilerSource(constantsBlock, projectPath), parseBlock))
		)
	);
	program.ast.functions.push(
		...includedFunctions.map(func => {
			const ast = compileSourceToAST<ValidatedFunctionAST>(createCompilerSource(func, projectPath), parseBlock);
			return qualify(renameIncludedFunction(ast, func.bindings), ast.name);
		}),
		...project.functions.map(func =>
			qualify(compileSourceToAST<ValidatedFunctionAST>(createCompilerSource(func, projectPath), parseBlock))
		)
	);

	for (const block of project.signatures) {
		const ast = qualify(
			compileSourceToAST<ValidatedSignatureAST>(createCompilerSource(block, projectPath), parseBlock)
		);
		if (program.signatures.has(ast.name))
			throw getError(ErrorCode.DUPLICATE_IDENTIFIER, ast.signatureLine, { details: { identifier: ast.name } });
		if (
			ast.signature.parameters.length > MAX_FUNCTION_PARAMETERS ||
			ast.signature.returns.length > MAX_FUNCTION_RETURN_VALUES
		) {
			const overflow =
				ast.signature.parameters.length > MAX_FUNCTION_PARAMETERS
					? ast.lines.filter(line => line.instruction === 'param')[MAX_FUNCTION_PARAMETERS]
					: ast.signatureEndLine;
			throw getError(ErrorCode.FUNCTION_SIGNATURE_OVERFLOW, overflow, { symbol: ast.name });
		}
		program.signatures.set(ast.name, ast);
	}

	const selectedModules = selectModuleDefinitions(project.execution, projectPath, parseBlock);
	// Only names whose last declaration is a group can forward a child exposure.
	const groupTargets = new Set<string>();
	for (const block of project.execution) {
		if (block.type === 'group') {
			const groupPath = createChildProjectGroupPath(projectPath, block.name);
			const diagnosticSource: BlockDiagnosticSource = {
				kind: 'block',
				projectBlockId: block.id,
				projectGroupPath: projectPath,
			};
			appendGroupDeclarations(block.code, groupPath, projectPath, diagnosticSource, program);
			const child = appendUnit(block, groupPath, program, parseBlock, includedFunctionsByProjectPath);
			appendMemoryExposureAliases(program, groupPath, block.exposures, child.groupTargets, diagnosticSource);
			appendEntryExposures(
				program,
				groupPath,
				block.entryExposures,
				child.entries,
				child.groupTargets,
				diagnosticSource
			);
			groupTargets.add(block.name);
			const childMain = child.entries.get('main');
			if (childMain) ensureEntry(block.entry).steps.push({ type: 'entry', id: childMain.id });
			const childInit = child.entries.get('init');
			if (childInit) ensureEntry('init').steps.push({ type: 'entry', id: childInit.id });
			continue;
		}
		const moduleAst = selectedModules.get(block);
		if (!moduleAst) continue;
		groupTargets.delete(moduleAst.id);
		program.entryAliases.delete(createProjectModuleId(projectPath, moduleAst.id));
		const entry = entries.get(block.entry)!;
		const ast = {
			...qualify(moduleAst),
			projectBlockId: block.id,
			executionEntryName: entry.id,
		};
		program.ast.modules.push(ast);
		entry.steps.push({ type: 'module', id: ast.id });
	}
	return { entries, groupTargets };
}

/**
 * Parses and composes a recursive project tree into one globally planned compiler program.
 * Groups expand at their declaration positions; functions and constants remain hoisted.
 * Sibling group names are validated by the compiler facade before composition.
 */
export function composeProgram(
	project: ProjectObjectModel,
	parseBlock: SourceBlockParser = parseSourceBlock,
	includedFunctionsByProjectPath: IncludedFunctionsByProjectGroupPath = new Map()
): ComposedProgram {
	const program: ComposedProgram = {
		entries: [],
		signatures: new Map(),
		entryAliases: new Map(),
		entryExposures: [],
		callableBindings: [],
		ast: {
			modules: [],
			constants: [],
			functions: [],
		},
		memoryExposures: [],
		memoryAliases: new Map(),
		projectConstantNamespaceScopes: [],
		projectMemoryInitializerScopes: [],
	};

	appendUnit(project, ROOT_PROJECT_GROUP_PATH, program, parseBlock, includedFunctionsByProjectPath);
	resolveFunctionPasses(program);
	resolveCallableBindings(program);
	return program;
}
