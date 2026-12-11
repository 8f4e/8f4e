import { getError } from '@8f4e/compiler-diagnostics';
import type { CallLine, SemanticCallLine } from '@8f4e/language-spec';
import { ErrorCode } from '@8f4e/language-spec';
import type { ReferenceResolutionContext } from '../context';

/** Validates the function symbol after inline arguments have been normalized into pushes. */
export default function resolveCallReferences(line: CallLine, context: ReferenceResolutionContext): SemanticCallLine {
	const target = line.arguments[0];
	const fixedTarget = context.callableTargets.get(target.value);
	if (fixedTarget) return { ...line, arguments: [target], callTarget: { kind: 'fixed', function: fixedTarget } };
	const arity = context.namespace.functions!.arityByName[target.value];
	if (arity === undefined) {
		throw getError(ErrorCode.UNDEFINED_FUNCTION, line, { symbol: context.codeBlockId });
	}
	return { ...line, arguments: [target], callTarget: { kind: 'overload', arity } };
}
