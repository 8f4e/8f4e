import { getError } from '@8f4e/compiler-diagnostics';
import { type CallLine, ErrorCode } from '@8f4e/language-spec';
import type { ComposedProgram } from './types';

/** Assigns module-private callable identities without modifying the parser-owned AST. */
export function resolveCallableBindings(program: ComposedProgram): void {
	program.ast.modules = program.ast.modules.map(ast => {
		const aliases = new Map<string, string>();
		for (const line of ast.lines) {
			if (line.instruction !== 'fn&') continue;
			const [signatureName, local, reference] = line.arguments;
			const name = local.value.slice(local.value.lastIndexOf('/') + 1);
			const signature = program.signatures.get(signatureName.value);
			if (!signature)
				throw getError(ErrorCode.UNDEFINED_CALLABLE_SIGNATURE, line, { details: { identifier: signatureName.value } });
			const sourceTarget = reference.target;
			const targetName =
				sourceTarget.kind === 'exposed-entry'
					? program.entryAliases.get(sourceTarget.groupName)?.get(sourceTarget.publicName)
					: sourceTarget.name;
			if (!targetName)
				throw getError(ErrorCode.INVALID_CALLABLE_BINDING_TARGET, line, { details: { identifier: reference.value } });
			const aliasId = `${ast.id}:callable:${name}`;
			aliases.set(local.value, aliasId);
			program.callableBindings.push({
				moduleId: ast.id,
				name,
				aliasId,
				target:
					sourceTarget.kind === 'exposed-entry'
						? {
								kind: 'entry',
								name: targetName,
								publicPortId: `entry:${sourceTarget.groupName}:${sourceTarget.publicName}`,
							}
						: { kind: 'symbol', name: targetName },
				signature: signature.signature,
				line,
			});
		}
		return {
			...ast,
			lines: ast.lines.map(line => {
				if (line.instruction !== 'call') return line;
				const alias = aliases.get(line.arguments[0].value);
				return alias
					? ({ ...line, arguments: [{ ...line.arguments[0], value: alias }, ...line.arguments.slice(1)] } as CallLine)
					: line;
			}),
		};
	});
}
