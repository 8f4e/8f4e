import { getError } from '@8f4e/compiler-diagnostics';
import { createFunctionId, ErrorCode, type FunctionRegistry, type ResolvedCallableBinding } from '@8f4e/language-spec';
import type { ComposedProgram } from '@8f4e/program-composer/internal';

/** Registers private callable aliases while retaining the concrete target id for ordinary direct calls. */
export function registerCallableBindings(
	program: ComposedProgram,
	functions: FunctionRegistry
): Map<string, ResolvedCallableBinding[]> {
	const byModule = new Map<string, ResolvedCallableBinding[]>();
	for (const binding of program.callableBindings) {
		const parameters = binding.signature.parameters.map(param => param.type);
		const targetName = binding.target.name;
		const target = functions.byId[createFunctionId(targetName, parameters)];
		if (!target)
			throw getError(
				functions.arityByName[targetName] === undefined
					? ErrorCode.INVALID_CALLABLE_BINDING_TARGET
					: ErrorCode.CALLABLE_SIGNATURE_MISMATCH,
				binding.line,
				{
					details: { identifier: binding.line.arguments[2].value },
				}
			);
		if (
			target.signature.returns.length !== binding.signature.returns.length ||
			target.signature.returns.some((type, index) => type !== binding.signature.returns[index])
		) {
			throw getError(ErrorCode.CALLABLE_SIGNATURE_MISMATCH, binding.line, {
				details: { identifier: binding.line.arguments[2].value },
			});
		}
		functions.arityByName[binding.aliasId] = parameters.length;
		functions.byId[createFunctionId(binding.aliasId, parameters)] = {
			...target,
			name: binding.aliasId,
			signature: binding.signature,
		};
		const entries = byModule.get(binding.moduleId) ?? [];
		entries.push({
			name: binding.name,
			lineNumber: binding.line.lineNumber,
			signature: binding.signature,
			targetFunctionId: target.id,
			connectionId: binding.target.kind === 'entry' ? binding.target.publicPortId : target.id,
			targetName,
		});
		byModule.set(binding.moduleId, entries);
	}
	return byModule;
}
