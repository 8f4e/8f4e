import { getError } from '@8f4e/compiler-diagnostics';
import {
	type CallLine,
	type ComposedFunctionAST,
	type ComposedModuleAST,
	createProjectModuleId,
	ErrorCode,
} from '@8f4e/language-spec';
import type { ComposedProgram } from './types';

function rewriteCalls<TAst extends ComposedFunctionAST | ComposedModuleAST>(
	ast: TAst,
	aliases: ReadonlyMap<string, string>
): TAst {
	const localBindings = new Set(
		ast.lines.flatMap(line => (line.instruction === 'fn&' ? [line.arguments[1].value] : []))
	);
	return {
		...ast,
		lines: ast.lines.map(line => {
			if (line.instruction === 'fn&') {
				const reference = line.arguments[2];
				const target = reference.target.kind === 'symbol' ? aliases.get(reference.target.name) : undefined;
				return target
					? {
							...line,
							arguments: [
								line.arguments[0],
								line.arguments[1],
								{ ...reference, target: { kind: 'symbol' as const, name: target } },
							],
						}
					: line;
			}
			if (line.instruction !== 'call' || localBindings.has(line.arguments[0].value)) return line;
			const target = aliases.get(line.arguments[0].value);
			if (!target) return line;
			return {
				...line,
				arguments: [{ ...line.arguments[0], value: target }, ...line.arguments.slice(1)],
			} as CallLine;
		}),
	};
}

/** Binds explicit parent-function passes after every scope's declarations have been collected. */
export function resolveFunctionPasses(program: ComposedProgram): void {
	const functions = new Set(program.ast.functions.map(ast => ast.name));
	const entries = new Set(program.entries.map(entry => entry.id));
	const namespaces = new Set(program.ast.constants.map(ast => ast.id));
	const aliases = new Map<string, string>();
	// Composition records scopes before their children, so forwarded names can be passed again.
	const namespaceScopes = program.projectConstantNamespaceScopes.flatMap(scope => {
		const passes = scope.passes.filter(line => {
			const { parentName, localName } = line;
			const local = createProjectModuleId(scope.groupPath, localName);
			const parent = createProjectModuleId(scope.parentGroupPath, parentName);
			const target = aliases.get(parent) ?? (functions.has(parent) ? parent : undefined);
			const isNamespace = namespaces.has(parent);
			const signature = program.signatures.get(parent);
			if (signature) {
				if (program.signatures.has(local))
					throw getError(ErrorCode.DUPLICATE_IDENTIFIER, line, { details: { identifier: localName } });
				program.signatures.set(local, signature);
			}
			if (isNamespace) namespaces.add(local);
			if (!target) return !signature || isNamespace;
			if (functions.has(local) || entries.has(local) || aliases.has(local)) {
				throw getError(ErrorCode.DUPLICATE_IDENTIFIER, line, { details: { identifier: localName } });
			}
			aliases.set(local, target);
			// One name can identify both a function and a constant namespace; forward both.
			return isNamespace;
		});
		return passes.length > 0 ? [{ ...scope, passes }] : [];
	});
	program.projectConstantNamespaceScopes = namespaceScopes;
	if (aliases.size === 0) return;
	program.ast.modules = program.ast.modules.map(ast => rewriteCalls(ast, aliases));
	program.ast.functions = program.ast.functions.map(ast => rewriteCalls(ast, aliases));
}
