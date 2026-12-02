import {
	type Argument,
	ArgumentType,
	isValidModuleName,
	MODULE_NAME_PATTERN,
	type ProjectPassLine,
	projectInstructions,
} from '@8f4e/language-spec';
import { parseInstructionSourceLine, withSyntaxLine } from './parseLine';
import { SyntaxErrorCode, SyntaxIssue } from './syntax/syntaxError';

function readPassName(argument: Argument, kind: 'Namespace' | 'Alias'): string {
	if (argument.type !== ArgumentType.IDENTIFIER || !isValidModuleName(argument.value)) {
		throw new SyntaxIssue(
			SyntaxErrorCode.INVALID_IDENTIFIER,
			`Invalid ${kind.toLowerCase()} name. ${kind} names must match ${MODULE_NAME_PATTERN}.`
		);
	}
	if (argument.referenceKind === 'constant') {
		throw new SyntaxIssue(
			SyntaxErrorCode.INVALID_IDENTIFIER,
			`${kind} name "${argument.value}" uses a naming pattern reserved for constants.`
		);
	}
	return argument.value;
}

/** Parses one project-scope pass and normalizes its parent and local names. */
export function parseProjectPassLine(line: string, lineNumber: number): ProjectPassLine {
	const parsed = parseInstructionSourceLine(line, lineNumber);

	try {
		if (parsed.instruction !== projectInstructions.pass) {
			throw new SyntaxIssue(SyntaxErrorCode.UNRECOGNISED_INSTRUCTION);
		}
		if (parsed.arguments.length === 0) {
			throw new SyntaxIssue(SyntaxErrorCode.MISSING_ARGUMENT, 'Missing required namespace for pass.');
		}
		if (parsed.arguments.length > 2) {
			throw new SyntaxIssue(SyntaxErrorCode.INVALID_ARGUMENT, 'Too many arguments for pass.');
		}

		const [namespace, alias] = parsed.arguments;
		const parentName = readPassName(namespace, 'Namespace');
		const localName = alias === undefined ? parentName : readPassName(alias, 'Alias');

		return {
			diagnosticSource: { kind: 'document' },
			lineNumber,
			instruction: projectInstructions.pass,
			parentName,
			localName,
		};
	} catch (error) {
		if (error instanceof SyntaxIssue) {
			throw withSyntaxLine(error, lineNumber, parsed.instruction);
		}
		throw error;
	}
}
