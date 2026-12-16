import {
	ArgumentType,
	type CompilerASTLine,
	type CompileTimeOperand,
	isArrayMemoryDeclarationLine,
	isScalarMemoryDeclarationLine,
} from '@8f4e/language-spec';
import { parseInstructionTokens, parseLine, prepareSourceLines } from '@8f4e/tokenizer';

function parseSourceLine(line: string, lineNumber: number): CompilerASTLine | undefined {
	const result = parseLine(line, lineNumber);
	return result.ok ? result.value : undefined;
}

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

function isDirectiveComment(comment: string): boolean {
	return /^\s*@\w/.test(comment);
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
	const leadingWhitespace = splitComment(line).body.match(/^\s*/)?.[0] ?? '';
	const updatedLine = `${leadingWhitespace}${tokens.join(' ')}`;
	return comment !== undefined ? `${updatedLine} ;${comment}` : updatedLine;
}

export function removeIntermodularMemoryConnectionsFromCode(code: readonly string[]): string[] | undefined {
	const prepared = prepareSourceLines(code);
	const rowsByOwner = new Map<number, number[]>();
	for (let row = 0; row < code.length; row++) {
		const ownerRow = prepared.instructionLineBySourceLine[row];
		if (ownerRow === undefined) continue;
		let rows = rowsByOwner.get(ownerRow);
		if (!rows) rowsByOwner.set(ownerRow, (rows = []));
		rows.push(row);
	}

	const updatedCode = [...code];
	const deletedRows = new Set<number>();
	let didUpdate = false;

	for (const sourceLine of prepared.lines) {
		const ownerRow = sourceLine.lineNumber;
		const parsedLine = parseSourceLine(sourceLine.line, ownerRow + 1);
		if (!parsedLine) continue;

		const removedArgumentIndexes = getRemovedArgumentIndexes(parsedLine);
		if (removedArgumentIndexes.size === 0) continue;

		const rowTokens = new Map<number, string[]>();
		const tokenLocations: Array<{ row: number; tokenIndex: number }> = [];
		let canRewrite = true;
		for (const row of rowsByOwner.get(ownerRow) ?? [ownerRow]) {
			const tokens = parseInstructionTokens(code[row], row + 1);
			if (!tokens.ok) {
				canRewrite = false;
				break;
			}
			rowTokens.set(row, tokens.value);
			const startTokenIndex = row === ownerRow ? 0 : 1;
			for (let tokenIndex = startTokenIndex; tokenIndex < tokens.value.length; tokenIndex++) {
				tokenLocations.push({ row, tokenIndex });
			}
		}
		if (!canRewrite) continue;

		const removedTokensByRow = new Map<number, Set<number>>();
		for (const argumentIndex of removedArgumentIndexes) {
			const location = tokenLocations[argumentIndex + 1];
			if (!location) continue;
			let tokenIndexes = removedTokensByRow.get(location.row);
			if (!tokenIndexes) removedTokensByRow.set(location.row, (tokenIndexes = new Set()));
			tokenIndexes.add(location.tokenIndex);
		}
		if (removedTokensByRow.size === 0) continue;

		didUpdate = true;
		for (const [row, tokenIndexes] of removedTokensByRow) {
			const tokens = rowTokens.get(row)!;
			const keptTokens = tokens.filter((_token, tokenIndex) => !tokenIndexes.has(tokenIndex));
			const { body, comment } = splitComment(code[row]);

			if (row !== ownerRow && keptTokens.length === 1) {
				if (comment === undefined) {
					deletedRows.add(row);
					continue;
				}

				if (isDirectiveComment(comment)) {
					const ownerLine = (updatedCode[ownerRow] ?? code[ownerRow]).replace(/[ \t]+$/, '');
					updatedCode[ownerRow] = `${ownerLine} ;${comment}`;
					deletedRows.add(row);
					continue;
				}

				const leadingWhitespace = body.match(/^\s*/)?.[0] ?? '';
				updatedCode[row] = `${leadingWhitespace};${comment}`;
				continue;
			}

			updatedCode[row] = rewriteLine(code[row], keptTokens, comment);
		}
	}

	return didUpdate ? updatedCode.filter((_line, row) => !deletedRows.has(row)) : undefined;
}

export function hasIntermodularMemoryConnections(code: readonly string[]): boolean {
	return removeIntermodularMemoryConnectionsFromCode(code) !== undefined;
}
