import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import {
	ArgumentType,
	arrayMemoryDeclarationInstructions,
	type CompilerASTLine,
	isMemoryDeclarationLine,
	scalarMemoryDeclarationInstructions,
} from '@8f4e/language-spec';
import { findInstructionCommentStart, parseLine } from '@8f4e/tokenizer';
import getCodeBlockModuleId from '~/compiler-metadata/getCodeBlockModuleId';

const scalarMemoryDeclarationInstructionSet = new Set<string>(scalarMemoryDeclarationInstructions);
const arrayMemoryDeclarationInstructionSet = new Set<string>(arrayMemoryDeclarationInstructions);
function escapeRegExp(text: string): string {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseSourceLine(line: string, lineNumber: number): CompilerASTLine | undefined {
	const result = parseLine(line, lineNumber);
	return result.ok ? result.value : undefined;
}

function getMemoryDeclarationName(line: string, lineNumber: number, isArray = false): string | undefined {
	const parsedLine = parseSourceLine(line, lineNumber);
	if (
		!parsedLine ||
		!isMemoryDeclarationLine(parsedLine) ||
		!(isArray ? arrayMemoryDeclarationInstructionSet : scalarMemoryDeclarationInstructionSet).has(
			parsedLine.instruction
		)
	) {
		return undefined;
	}

	const [firstArg] = parsedLine.arguments;
	if (firstArg?.type !== ArgumentType.IDENTIFIER || firstArg.referenceKind !== 'plain') {
		return undefined;
	}

	return firstArg.value;
}

function replaceMemoryDeclarationDefault(
	line: string,
	memoryName: string,
	value: string,
	isArray = false
): string | undefined {
	const commentStart = findInstructionCommentStart(line);
	const body = commentStart === -1 ? line : line.slice(0, commentStart);
	const comment = commentStart === -1 ? undefined : line.slice(commentStart + 1);
	const prefix = new RegExp(`^\\s*\\S+\\s+${escapeRegExp(memoryName)}${isArray ? '\\s+\\S+' : ''}(?=\\s|$)`).exec(
		body
	)?.[0];
	if (!prefix) {
		return undefined;
	}

	return `${prefix.trimEnd()}${value ? ` ${value}` : ''}${comment !== undefined ? ` ;${comment}` : ''}`;
}

export interface MemoryDefaultValue {
	moduleId: string;
	memoryName: string;
	value: string;
	isArray: boolean;
}

export interface MemoryDefaultEdit {
	codeBlock: EditorCodeBlock;
	code: string[];
}

/** Routes groups of resolved memory defaults to their source owners. Each group is saved together. */
export function getMemoryDefaultEdits(state: State, groups: MemoryDefaultValue[][]): MemoryDefaultEdit[] {
	const owners = new Map<string, EditorCodeBlock>();
	const collectOwners = (blocks: EditorCodeBlock[]) => {
		for (const block of blocks) {
			if (block.childLevel !== undefined) collectOwners(block.childLevel?.blocks);
			else if (block.blockType === 'module') owners.set(getCodeBlockModuleId(block), block);
		}
	};
	collectOwners(state.project.rootLevel.blocks);

	const updates = new Map<EditorCodeBlock, string[]>();
	for (const group of groups) {
		const edits = group.map(edit => {
			const owner = owners.get(edit.moduleId);
			if (!owner) return;
			const code = updates.get(owner) ?? owner.code;
			const row = code.findIndex(
				(line, index) => getMemoryDeclarationName(line, index + 1, edit.isArray) === edit.memoryName
			);
			if (row === -1) return;
			const line = replaceMemoryDeclarationDefault(code[row], edit.memoryName, edit.value, edit.isArray);
			return line === undefined ? undefined : { owner, row, line };
		});
		// Save a group only when all of its declarations can be updated, including across different owners.
		if (!edits.every(edit => edit !== undefined)) continue;
		for (const edit of edits) {
			const code = updates.get(edit.owner) ?? [...edit.owner.code];
			code[edit.row] = edit.line;
			updates.set(edit.owner, code);
		}
	}

	return [...updates].flatMap(([codeBlock, code]) =>
		code.some((line, row) => line !== codeBlock.code[row]) ? [{ codeBlock, code }] : []
	);
}
