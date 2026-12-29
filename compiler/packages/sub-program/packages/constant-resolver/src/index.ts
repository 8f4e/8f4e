import { getError } from '@8f4e/compiler-diagnostics';
import type {
	Argument,
	ArgumentLiteral,
	CompilerASTLine,
	CompileTimeOperand,
	Const,
	ConstantResolutionBlockFacts,
	ConstantResolutionLineFacts,
	ConstLine,
	ProjectConstantNamespaceScope,
	ProjectPassLine,
	ValidatedConstantsAST,
	ValidatedFunctionAST,
	ValidatedModuleAST,
} from '@8f4e/language-spec';
import { ArgumentType, createProjectModuleId, ErrorCode, isBinaryCompileTimeExpression } from '@8f4e/language-spec';
import { resolveCompileTimeExpression } from '@8f4e/semantic-utils';

type ConstantResolvableAST = ValidatedModuleAST | ValidatedConstantsAST | ValidatedFunctionAST;
type ConstantNamespaceAST = ValidatedModuleAST | ValidatedConstantsAST;
export type ConstantEnvironment = Readonly<Record<string, Const>>;
export type ConstantNamespaceMap = Readonly<Record<string, ConstantEnvironment>>;

export interface ResolveConstantsSubProgramAST<
	TModule extends ValidatedModuleAST = ValidatedModuleAST,
	TConstants extends ValidatedConstantsAST = ValidatedConstantsAST,
	TFunction extends ValidatedFunctionAST = ValidatedFunctionAST,
> {
	modules: readonly TModule[];
	constants: readonly TConstants[];
	functions: readonly TFunction[];
}

export interface ResolveConstantsInput<
	TModule extends ValidatedModuleAST = ValidatedModuleAST,
	TConstants extends ValidatedConstantsAST = ValidatedConstantsAST,
	TFunction extends ValidatedFunctionAST = ValidatedFunctionAST,
> {
	ast: ResolveConstantsSubProgramAST<TModule, TConstants, TFunction>;
	projectConstantNamespaceScopes?: readonly ProjectConstantNamespaceScope[];
}

export interface ConstantResolutionReport {
	modules: ConstantResolutionBlockFacts[];
	constants: ConstantResolutionBlockFacts[];
	functions: ConstantResolutionBlockFacts[];
}

export interface ResolveConstantsResult {
	namespaces: ConstantNamespaceMap;
	references: ConstantResolutionReport;
}

export const ConstantResolverErrorCode = {
	DUPLICATE_NAMESPACE: 'DUPLICATE_NAMESPACE',
	UNRESOLVED_PASSED_NAMESPACE: 'UNRESOLVED_PASSED_NAMESPACE',
	UNRESOLVED_CONSTANT_VALUE: 'UNRESOLVED_CONSTANT_VALUE',
	UNRESOLVED_NAMESPACE: 'UNRESOLVED_NAMESPACE',
} as const;

export type ConstantResolverErrorCodeValue = (typeof ConstantResolverErrorCode)[keyof typeof ConstantResolverErrorCode];

function constantError(code: ConstantResolverErrorCodeValue, detail: string, line: CompilerASTLine | ProjectPassLine) {
	return getError(ErrorCode.CONSTANT_RESOLUTION_FAILED, line, { details: { reason: `${detail} (${code})` } });
}

export interface ResolveConstantsOptions {
	readonly namespaces?: ConstantNamespaceMap;
}

function literalToConst(argument: ArgumentLiteral): Const {
	return {
		value: argument.value,
		isInteger: argument.isInteger,
		...(argument.isFloat64 ? { isFloat64: true } : {}),
	};
}

function constToLiteral(resolved: Const): ArgumentLiteral {
	return {
		type: ArgumentType.LITERAL,
		value: resolved.value,
		isInteger: resolved.isInteger,
		...(resolved.isFloat64 ? { isFloat64: true } : {}),
	};
}

function resolveConstantOperand(operand: CompileTimeOperand, constants: ConstantEnvironment): Const | undefined {
	if (operand.type === ArgumentType.LITERAL) {
		return literalToConst(operand);
	}

	return operand.referenceKind === 'constant' ? constants[operand.value] : undefined;
}

function resolveConstantArgument(argument: Argument, constants: ConstantEnvironment): Const | undefined {
	if (argument.type === ArgumentType.LITERAL) {
		return literalToConst(argument);
	}

	if (argument.type === ArgumentType.IDENTIFIER) {
		return resolveConstantOperand(argument, constants);
	}

	if (argument.type !== ArgumentType.COMPILE_TIME_EXPRESSION) {
		return undefined;
	}

	return resolveCompileTimeExpression(argument, operand => resolveConstantOperand(operand, constants));
}

function resolveConstantArgumentReference(
	argument: Argument,
	constants: ConstantEnvironment,
	line: CompilerASTLine
): Argument {
	const operands =
		argument.type === ArgumentType.COMPILE_TIME_EXPRESSION
			? [argument.left, ...(isBinaryCompileTimeExpression(argument) ? [argument.right] : [])]
			: [argument];
	for (const operand of operands) {
		if (operand.type === ArgumentType.IDENTIFIER && operand.referenceKind === 'constant' && !constants[operand.value]) {
			throw getError(ErrorCode.UNDECLARED_IDENTIFIER, line, { details: { identifier: operand.value } });
		}
	}

	if (argument.type === ArgumentType.IDENTIFIER) {
		const resolved = resolveConstantOperand(argument, constants);
		return resolved ? constToLiteral(resolved) : argument;
	}

	if (argument.type !== ArgumentType.COMPILE_TIME_EXPRESSION) {
		return argument;
	}
	const resolved = resolveCompileTimeExpression(argument, operand => resolveConstantOperand(operand, constants));
	if (resolved) {
		return constToLiteral(resolved);
	}

	const left = resolveConstantOperandReference(argument.left, constants);
	if (!isBinaryCompileTimeExpression(argument)) {
		return left === argument.left ? argument : { ...argument, left };
	}

	const right = resolveConstantOperandReference(argument.right, constants);
	if (left === argument.left && right === argument.right) {
		return argument;
	}

	return {
		...argument,
		left,
		right,
	};
}

function resolveConstantOperandReference(
	operand: CompileTimeOperand,
	constants: ConstantEnvironment
): CompileTimeOperand {
	const resolved = operand.type === ArgumentType.IDENTIFIER ? resolveConstantOperand(operand, constants) : undefined;
	return resolved ? constToLiteral(resolved) : operand;
}

function resolveConstLine(line: ConstLine, constants: Record<string, Const>): Const {
	const resolved = resolveConstantArgument(line.arguments[1], constants);
	if (!resolved) {
		throw constantError(
			ConstantResolverErrorCode.UNRESOLVED_CONSTANT_VALUE,
			`Unable to resolve constant ${line.arguments[0].value}`,
			line
		);
	}

	constants[line.arguments[0].value] = resolved;
	return resolved;
}

function importConstants(
	line: CompilerASTLine,
	constants: Record<string, Const>,
	namespaces: ConstantNamespaceMap
): boolean {
	if (line.instruction !== 'use') {
		return true;
	}

	const namespace = namespaces[line.arguments[0].value];
	if (!namespace) {
		return false;
	}

	Object.assign(constants, namespace);
	return true;
}

interface PendingNamespace {
	readonly id: string;
	readonly index: number;
	readonly lines: readonly CompilerASTLine[];
	readonly constants: Record<string, Const>;
	readonly dependents: PendingNamespace[];
	nextLine: number;
	/** The back-to-front sweep over all namespaces in which this one becomes resolvable. */
	sweep: number;
}

/** Resumes at the last blocked line and returns the namespace still being waited on, if any. */
function collectUntilBlocked(
	pending: PendingNamespace,
	pendingById: ReadonlyMap<string, PendingNamespace>,
	namespaces: ConstantNamespaceMap,
	namespaceAliases: ConstantNamespaceAliases
): string | undefined {
	for (; pending.nextLine < pending.lines.length; pending.nextLine++) {
		const line = pending.lines[pending.nextLine];
		if (line.instruction === 'use') {
			const targetId = resolveNamespaceId(line.arguments[0].value, namespaceAliases);
			if (!namespaces[targetId]) {
				return targetId;
			}
			const target = pendingById.get(targetId);
			if (target) {
				pending.sweep = Math.max(pending.sweep, target.index < pending.index ? target.sweep + 1 : target.sweep);
			}
			Object.assign(pending.constants, namespaces[targetId]);
		} else if (line.instruction === 'const') {
			resolveConstLine(line, pending.constants);
		}
	}

	return undefined;
}

function findUnresolvedUseLine(
	asts: readonly ConstantNamespaceAST[],
	namespaces: ConstantNamespaceMap,
	namespaceAliases: ConstantNamespaceAliases
): CompilerASTLine | undefined {
	for (const ast of asts) {
		for (const line of ast.lines) {
			if (line.instruction === 'use' && !resolveNamespace(line.arguments[0].value, namespaces, namespaceAliases)) {
				return line;
			}
		}
	}

	return undefined;
}

function flattenSubProgramAST(input: ResolveConstantsSubProgramAST): ConstantResolvableAST[] {
	return [...input.modules, ...input.constants, ...input.functions];
}

function collectConstantNamespacesFromAsts(
	asts: readonly ConstantResolvableAST[],
	projectConstantNamespaceScopes: readonly ProjectConstantNamespaceScope[] = [],
	options: ResolveConstantsOptions = {}
): ConstantNamespaceMap {
	const namespaces: Record<string, ConstantEnvironment> = { ...(options.namespaces ?? {}) };
	const namespaceAsts = asts.filter((ast): ast is ConstantNamespaceAST => {
		return ast.type === 'module' || ast.type === 'constants';
	});
	const namespaceAliases = buildProjectNamespaceAliases(projectConstantNamespaceScopes, namespaceAsts, namespaces);
	const astsByNamespace = new Map<string, ConstantNamespaceAST[]>();
	for (const ast of namespaceAsts) {
		const previous = astsByNamespace.get(ast.id);
		if (
			Object.hasOwn(namespaces, ast.id) ||
			(previous && (ast.type !== 'constants' || previous[0].type !== 'constants'))
		) {
			throw constantError(
				ConstantResolverErrorCode.DUPLICATE_NAMESPACE,
				`Duplicate constant namespace ${ast.id}`,
				previous?.[0].lines[0] ?? ast.lines[0]
			);
		}
		if (previous) {
			previous.push(ast);
		} else {
			astsByNamespace.set(ast.id, [ast]);
		}
	}
	const pendingById = new Map<string, PendingNamespace>();
	for (const [id, asts] of astsByNamespace) {
		pendingById.set(id, {
			id,
			index: pendingById.size,
			lines: asts.flatMap(ast => ast.lines),
			constants: {},
			dependents: [],
			nextLine: 0,
			sweep: 0,
		});
	}
	const ready = [...pendingById.values()].reverse();
	let failure: { pending: PendingNamespace; error: unknown } | undefined;

	// Blocked namespaces wait on one dependency at a time and rejoin the queue when it is published.
	for (const pending of ready) {
		try {
			const blockedOn = collectUntilBlocked(pending, pendingById, namespaces, namespaceAliases);
			if (blockedOn !== undefined) {
				pendingById.get(blockedOn)?.dependents.push(pending);
				continue;
			}
		} catch (error) {
			// Queue order depends on the graph, so keep the error from the earliest back-to-front sweep.
			if (
				!failure ||
				pending.sweep < failure.pending.sweep ||
				(pending.sweep === failure.pending.sweep && pending.index > failure.pending.index)
			) {
				failure = { pending, error };
			}
			continue;
		}

		namespaces[pending.id] = pending.constants;
		for (const dependent of pending.dependents) {
			ready.push(dependent);
		}
	}

	if (failure) {
		throw failure.error;
	}

	const unresolved = [...astsByNamespace.values()].filter(([ast]) => !Object.hasOwn(namespaces, ast.id));
	if (unresolved.length > 0) {
		throw constantError(
			ConstantResolverErrorCode.UNRESOLVED_NAMESPACE,
			'Unable to resolve constant namespace dependencies',
			findUnresolvedUseLine(unresolved.flat(), namespaces, namespaceAliases) ?? unresolved[0][0].lines[0]
		);
	}

	for (const [alias, target] of namespaceAliases) {
		const namespace = resolveNamespace(target, namespaces, namespaceAliases);
		if (!namespace) {
			throw new Error(`Resolved project namespace alias ${alias} has no target namespace`);
		}
		namespaces[alias] = namespace;
	}

	return namespaces;
}

function collectConstantNamespaces(
	input: ResolveConstantsInput,
	options: ResolveConstantsOptions = {}
): ConstantNamespaceMap {
	return collectConstantNamespacesFromAsts(
		flattenSubProgramAST(input.ast),
		input.projectConstantNamespaceScopes,
		options
	);
}

type ConstantNamespaceAliases = ReadonlyMap<string, string>;

function resolveNamespaceId(namespaceId: string, namespaceAliases: ConstantNamespaceAliases): string {
	let resolvedId = namespaceId;
	while (namespaceAliases.has(resolvedId)) {
		resolvedId = namespaceAliases.get(resolvedId)!;
	}
	return resolvedId;
}

function resolveNamespace(
	namespaceId: string,
	namespaces: ConstantNamespaceMap,
	namespaceAliases: ConstantNamespaceAliases
): ConstantEnvironment | undefined {
	return namespaces[resolveNamespaceId(namespaceId, namespaceAliases)];
}

function buildProjectNamespaceAliases(
	scopes: readonly ProjectConstantNamespaceScope[],
	asts: readonly (ValidatedModuleAST | ValidatedConstantsAST)[],
	externalNamespaces: ConstantNamespaceMap
): ConstantNamespaceAliases {
	const aliases = new Map<string, string>();
	const passLinesByAlias = new Map<string, ProjectPassLine>();
	const astNamespaceIds = new Set(asts.map(ast => ast.id));
	const constantNamespaceIds = new Set(asts.filter(ast => ast.type === 'constants').map(ast => ast.id));

	for (const scope of scopes) {
		for (const line of scope.passes) {
			const alias = createProjectModuleId(scope.groupPath, line.localName);
			if (aliases.has(alias) || astNamespaceIds.has(alias) || Object.hasOwn(externalNamespaces, alias)) {
				throw constantError(
					ConstantResolverErrorCode.DUPLICATE_NAMESPACE,
					`Duplicate constant namespace ${alias}`,
					line
				);
			}

			const target = createProjectModuleId(scope.parentGroupPath, line.parentName);
			aliases.set(alias, target);
			passLinesByAlias.set(alias, line);
		}
	}

	const availableTargets = new Set([...constantNamespaceIds, ...Object.keys(externalNamespaces), ...aliases.keys()]);
	for (const [alias, target] of aliases) {
		if (!availableTargets.has(target)) {
			const line = passLinesByAlias.get(alias)!;
			throw constantError(
				ConstantResolverErrorCode.UNRESOLVED_PASSED_NAMESPACE,
				`Passed name ${line.parentName} is undefined in the parent project scope`,
				line
			);
		}
	}

	return aliases;
}

function haveSameArguments(left: CompilerASTLine['arguments'], right: CompilerASTLine['arguments']): boolean {
	return left.length === right.length && left.every((argument, index) => argument === right[index]);
}

function collectLineFacts(
	sourceLine: CompilerASTLine,
	resolvedArguments: CompilerASTLine['arguments'] | undefined
): ConstantResolutionLineFacts | undefined {
	if (!resolvedArguments || haveSameArguments(sourceLine.arguments, resolvedArguments)) {
		return undefined;
	}

	return { arguments: resolvedArguments };
}

function resolveConstantsInASTWithNamespaces(
	ast: ConstantResolvableAST,
	namespaces: ConstantNamespaceMap,
	constants: Record<string, Const> = {}
): ConstantResolutionBlockFacts {
	const lineFacts = ast.lines.map(line => {
		if (!importConstants(line, constants, namespaces)) {
			throw constantError(ConstantResolverErrorCode.UNRESOLVED_NAMESPACE, 'Unable to resolve constant namespace', line);
		}

		if (line.instruction === 'const') {
			const resolvedValue = constToLiteral(resolveConstLine(line, constants));
			return collectLineFacts(line, [line.arguments[0], resolvedValue] as CompilerASTLine['arguments']);
		}

		// Callable declarations contain symbol names and parsed targets, not constant operands.
		if (line.instruction === 'use' || line.instruction === 'fn&') {
			return undefined;
		}

		const resolvedArguments = line.arguments.map(argument =>
			resolveConstantArgumentReference(argument, constants, line)
		);
		return collectLineFacts(line, resolvedArguments);
	});

	return { lineFacts };
}

export function resolveConstants<
	TModule extends ValidatedModuleAST,
	TConstants extends ValidatedConstantsAST,
	TFunction extends ValidatedFunctionAST,
>(
	input: ResolveConstantsInput<TModule, TConstants, TFunction>,
	options: ResolveConstantsOptions = {}
): ResolveConstantsResult {
	const namespaces = collectConstantNamespaces(input, options);
	const constantsByNamespace = new Map<string, Record<string, Const>>();
	return {
		namespaces,
		references: {
			modules: input.ast.modules.map(ast => resolveConstantsInASTWithNamespaces(ast, namespaces)),
			constants: input.ast.constants.map(ast => {
				const constants = constantsByNamespace.get(ast.id) ?? {};
				constantsByNamespace.set(ast.id, constants);
				return resolveConstantsInASTWithNamespaces(ast, namespaces, constants);
			}),
			functions: input.ast.functions.map(ast => resolveConstantsInASTWithNamespaces(ast, namespaces)),
		},
	};
}

export type { ConstantResolvableAST };
