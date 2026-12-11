import { getError } from '@8f4e/compiler-diagnostics';
import { ErrorCode, type FunctionSignature } from '@8f4e/language-spec';
import type { ComposedProgram } from './types';

const VOID_SIGNATURE: FunctionSignature = { parameters: [], returns: [] };

/** Resolves scoped callable dependencies without rewriting their source calls. */
export function resolveCallableBindings(program: ComposedProgram): void {
	for (const ast of program.ast.modules) {
		for (const line of ast.lines) {
			if (line.instruction !== 'fn&') continue;
			const [signatureName, local, reference] = line.arguments;
			const name = local.value.slice(local.value.lastIndexOf('/') + 1);
			const unqualifiedSignatureName = signatureName.value.slice(signatureName.value.lastIndexOf('/') + 1);
			const signature =
				program.signatures.get(signatureName.value)?.signature ??
				(unqualifiedSignatureName === 'void' ? VOID_SIGNATURE : undefined);
			if (!signature)
				throw getError(ErrorCode.UNDEFINED_CALLABLE_SIGNATURE, line, { details: { identifier: signatureName.value } });
			const sourceTarget = reference.target;
			const targetName =
				sourceTarget.kind === 'exposed-entry'
					? program.entryAliases.get(sourceTarget.groupName)?.get(sourceTarget.publicName)
					: sourceTarget.name;
			if (!targetName)
				throw getError(ErrorCode.INVALID_CALLABLE_BINDING_TARGET, line, { details: { identifier: reference.value } });
			program.callableBindings.push({
				moduleId: ast.id,
				name,
				target:
					sourceTarget.kind === 'exposed-entry'
						? {
								kind: 'entry',
								name: targetName,
								publicPortId: `entry:${sourceTarget.groupName}:${sourceTarget.publicName}`,
							}
						: { kind: 'symbol', name: targetName },
				signature,
				line,
			});
		}
	}
}
