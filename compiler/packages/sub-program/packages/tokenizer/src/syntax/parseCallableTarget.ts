import { type Argument, ArgumentType, type CallableTargetArgument, isValidModuleName } from '@8f4e/language-spec';
import { SyntaxErrorCode, SyntaxIssue } from './syntaxError';

/** Retains callable target syntax while the instruction's arguments are parsed. */
export function parseCallableTarget(argument: Argument): CallableTargetArgument {
	if (argument.type === ArgumentType.IDENTIFIER && !argument.value.startsWith('&')) {
		const parts = argument.value.split(':');
		if (parts.length === 1) return { ...argument, target: { kind: 'symbol', name: argument.value } };
		if (parts.length === 2 && parts.every(isValidModuleName)) {
			return { ...argument, target: { kind: 'exposed-entry', groupName: parts[0], publicName: parts[1] } };
		}
	}
	throw new SyntaxIssue(
		SyntaxErrorCode.INVALID_ARGUMENT,
		'Invalid argument for fn&: expected a function, entry, or group:exposedEntry without an & prefix.'
	);
}
