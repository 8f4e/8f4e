import { getError } from '@8f4e/compiler-diagnostics';
import {
	ArgumentType,
	type CallLine,
	ErrorCode,
	isMemoryDeclarationLine,
	isReferenceSlotLine,
} from '@8f4e/language-spec';
import type { ComposedProgram } from './types';

/** Assigns module-private callable identities without modifying the parser-owned AST. */
export function resolveCallableBindings(program: ComposedProgram): void {
	program.ast.modules = program.ast.modules.map(ast => {
		const aliases = new Map<string, string>();
		const declarations = new Set<string>();
		for (const line of ast.lines) {
			if (
				!isMemoryDeclarationLine(line) &&
				!isReferenceSlotLine(line) &&
				line.instruction !== 'const' &&
				line.instruction !== 'local'
			)
				continue;
			const argument = line.arguments[line.instruction === 'local' ? 1 : 0];
			if (argument?.type === ArgumentType.IDENTIFIER) declarations.add(argument.value);
		}
		for (const line of ast.lines) {
			if (line.instruction !== 'fn&') continue;
			const [signatureName, local, reference] = line.arguments;
			const name = local.value.slice(local.value.lastIndexOf('/') + 1);
			if (aliases.has(local.value) || declarations.has(name))
				throw getError(ErrorCode.DUPLICATE_IDENTIFIER, line, { details: { identifier: name } });
			const signature = program.signatures.get(signatureName.value);
			if (!signature)
				throw getError(ErrorCode.UNDEFINED_CALLABLE_SIGNATURE, line, { details: { identifier: signatureName.value } });
			const parts = reference.value.split(':');
			const targetName = parts.length === 2 ? program.entryAliases.get(parts[0])?.get(parts[1]) : reference.value;
			if (!targetName)
				throw getError(ErrorCode.INVALID_CALLABLE_BINDING_TARGET, line, { details: { identifier: reference.value } });
			const aliasId = `${ast.id}:callable:${name}`;
			aliases.set(local.value, aliasId);
			program.callableBindings.push({
				moduleId: ast.id,
				name,
				aliasId,
				target:
					parts.length === 2
						? { kind: 'entry', name: targetName, publicPortId: `entry:${reference.value}` }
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
