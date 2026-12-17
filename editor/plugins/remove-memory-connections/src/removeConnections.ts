import type {
	CodeBlockSourcePreparation,
	CodeBlockSourceTokenLocation,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import {
	ArgumentType,
	type CompilerASTLine,
	type CompileTimeOperand,
	isArrayMemoryDeclarationLine,
	isScalarMemoryDeclarationLine,
} from '@8f4e/language-spec';

function splitComment(line: string): { body: string; comment?: string } {
	let isString = false;
	let isEscaped = false;

	for (let index = 0; index < line.length; index++) {
		const char = line[index];
		if (isEscaped) {
			isEscaped = false;
			continue;
		}
		if (char === '\\' && isString) {
			isEscaped = true;
			continue;
		}
		if (char === '"') {
			isString = !isString;
			continue;
		}
		if (char === ';' && !isString) {
			return {
				body: line.slice(0, index),
				comment: line.slice(index + 1),
			};
		}
	}

	return { body: line };
}

function getLeadingWhitespace(line: string): string {
	return line.match(/^\s*/)?.[0] ?? '';
}

function hasTrailingDirective(directives: readonly ParsedDirectiveRecord[], row: number): boolean {
	return directives.some(directive => directive.isTrailing && directive.sourceLineIndex === row);
}

function getMemoryDefaultArgumentStartIndex(parsedLine: CompilerASTLine): number | undefined {
	if (isArrayMemoryDeclarationLine(parsedLine)) {
		return 2;
	}

	if (!isScalarMemoryDeclarationLine(parsedLine)) {
		return undefined;
	}

	const [firstArg] = parsedLine.arguments;
	return firstArg?.type === ArgumentType.IDENTIFIER && firstArg.referenceKind === 'plain' ? 1 : undefined;
}

function isIntermodularOperand(operand: CompileTimeOperand): boolean {
	return operand.type === ArgumentType.IDENTIFIER && operand.scope === 'intermodule';
}

function isIntermodularMemorySourceArgument(argument: CompilerASTLine['arguments'][number]): boolean {
	if (argument.type === ArgumentType.IDENTIFIER) {
		return argument.scope === 'intermodule';
	}

	return (
		argument.type === ArgumentType.COMPILE_TIME_EXPRESSION &&
		(isIntermodularOperand(argument.left) || (argument.right !== undefined && isIntermodularOperand(argument.right)))
	);
}

function getRemovedArgumentIndexes(parsedLine: CompilerASTLine): Set<number> {
	const removedArgumentIndexes = new Set<number>();
	const defaultArgumentStartIndex = getMemoryDefaultArgumentStartIndex(parsedLine);
	if (defaultArgumentStartIndex === undefined) {
		return removedArgumentIndexes;
	}

	for (let argumentIndex = defaultArgumentStartIndex; argumentIndex < parsedLine.arguments.length; argumentIndex++) {
		if (isIntermodularMemorySourceArgument(parsedLine.arguments[argumentIndex])) {
			removedArgumentIndexes.add(argumentIndex);
		}
	}

	return removedArgumentIndexes;
}

function rewriteLine(line: string, tokens: readonly string[], comment: string | undefined): string {
	const leadingWhitespace = getLeadingWhitespace(splitComment(line).body);
	const updatedLine = `${leadingWhitespace}${tokens.join(' ')}`;
	return comment !== undefined ? `${updatedLine} ;${comment}` : updatedLine;
}

export function removeIntermodularMemoryConnectionsFromCode(
	code: readonly string[],
	sourcePreparation: CodeBlockSourcePreparation,
	directives: readonly ParsedDirectiveRecord[]
): string[] | undefined {
	const { instructionLineBySourceLine, parsedMemoryLineBySourceLine, tokenLocationsBySourceLine } = sourcePreparation;
	const updatedCode = [...code];
	const deletedRows = new Set<number>();
	let didUpdate = false;

	for (let ownerRow = 0; ownerRow < code.length; ownerRow++) {
		if (instructionLineBySourceLine[ownerRow] !== ownerRow) continue;
		const parsedLine = parsedMemoryLineBySourceLine[ownerRow];
		if (!parsedLine) continue;

		const removedArgumentIndexes = getRemovedArgumentIndexes(parsedLine);
		if (removedArgumentIndexes.size === 0) continue;

		const tokenLocations = tokenLocationsBySourceLine[ownerRow];
		if (!tokenLocations) continue;
		const logicalTokenLocations = tokenLocations.filter(location => !location.isContinuationMarker);
		const rowTokens = new Map<number, string[]>();
		for (const location of tokenLocations) {
			let tokens = rowTokens.get(location.row);
			if (!tokens) rowTokens.set(location.row, (tokens = []));
			tokens[location.tokenIndex] = location.text;
		}

		const removedTokensByRow = new Map<number, Set<number>>();
		for (const argumentIndex of removedArgumentIndexes) {
			const location: CodeBlockSourceTokenLocation | undefined = logicalTokenLocations[argumentIndex + 1];
			if (!location) continue;
			let tokenIndexes = removedTokensByRow.get(location.row);
			if (!tokenIndexes) removedTokensByRow.set(location.row, (tokenIndexes = new Set()));
			tokenIndexes.add(location.tokenIndex);
		}
		if (removedTokensByRow.size === 0) continue;

		didUpdate = true;
		const rowChanges = new Map<number, string | undefined>();
		const releasedRows: number[] = [];
		const movedDirectives: string[] = [];

		for (const [row, tokenIndexes] of removedTokensByRow) {
			const tokens = rowTokens.get(row)!;
			const keptTokens = tokens.filter((_token, tokenIndex) => !tokenIndexes.has(tokenIndex));
			const { body, comment } = splitComment(code[row]);

			if (row !== ownerRow && keptTokens.length === 1) {
				if (comment === undefined) {
					rowChanges.set(row, undefined);
					releasedRows.push(row);
					continue;
				}

				if (hasTrailingDirective(directives, row)) {
					movedDirectives.push(comment);
					rowChanges.set(row, undefined);
					releasedRows.push(row);
					continue;
				}

				rowChanges.set(row, `${getLeadingWhitespace(body)};${comment}`);
				continue;
			}

			rowChanges.set(row, rewriteLine(code[row], keptTokens, comment));
		}

		let ownerLine = rowChanges.get(ownerRow) ?? code[ownerRow];
		let ownerHasDirective = hasTrailingDirective(directives, ownerRow);
		const standaloneComments: string[] = [];

		for (const directiveComment of movedDirectives) {
			const { body, comment: existingComment } = splitComment(ownerLine);
			const bodyWithoutTrailingWhitespace = body.replace(/[ \t]+$/, '');

			if (existingComment === undefined) {
				ownerLine = `${bodyWithoutTrailingWhitespace} ;${directiveComment}`;
				ownerHasDirective = true;
				continue;
			}

			if (!ownerHasDirective) {
				standaloneComments.push(`;${existingComment}`);
				ownerLine = `${bodyWithoutTrailingWhitespace} ;${directiveComment}`;
				ownerHasDirective = true;
				continue;
			}

			standaloneComments.push(`;${directiveComment}`);
		}

		if (rowChanges.has(ownerRow) || movedDirectives.length > 0) {
			rowChanges.set(ownerRow, ownerLine);
		}
		for (let index = 0; index < releasedRows.length; index++) {
			const comment = standaloneComments[index];
			if (comment === undefined) continue;
			const row = releasedRows[index];
			rowChanges.set(row, `${getLeadingWhitespace(code[row])}${comment}`);
		}

		for (const [row, line] of rowChanges) {
			if (line === undefined) deletedRows.add(row);
			else updatedCode[row] = line;
		}
	}

	return didUpdate ? updatedCode.filter((_line, row) => !deletedRows.has(row)) : undefined;
}

export function hasIntermodularMemoryConnections(
	code: readonly string[],
	sourcePreparation: CodeBlockSourcePreparation,
	directives: readonly ParsedDirectiveRecord[]
): boolean {
	return removeIntermodularMemoryConnectionsFromCode(code, sourcePreparation, directives) !== undefined;
}
