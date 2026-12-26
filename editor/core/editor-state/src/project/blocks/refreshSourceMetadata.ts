import type { CodeBlockSourcePreparation, EditorCodeBlock, ProjectLevel } from '@8f4e/editor-state-types';
import {
	type CompilerASTLine,
	createChildProjectGroupPath,
	isMemoryDeclarationInstructionName,
	isReferenceSlotInstruction,
} from '@8f4e/language-spec';
import { parseLine, prepareSourceLines } from '@8f4e/tokenizer';
import parsePositionDirective from '../../directives/block/positionDirective';
import { prepareRuntimeDirectives } from '../../directives/directiveRecords';
import { getHideDirectiveValidation } from '../../directives/hideConnectorValidation';
import { clampSourcePosition } from '../../layout/text-geometry/clampSourcePosition';
import { getTabStopsByLine } from '../../layout/text-geometry/tabLayout';
import { updateProjectGroupMemoryExposureDeclarations } from '../../memory/projectGroupMemoryExposures';
import { supportsExecutionEntry } from '../entries/supportsExecutionEntry';
import { updateProjectLevelPath } from '../tree';
import getCodeBlockNameFromSource from './getCodeBlockNameFromSource';
import getCodeBlockTypeFromSource from './getCodeBlockTypeFromSource';
import { isProjectGroupCodeBlock } from './isProjectGroupCodeBlock';

function prepareBlockSource(
	code: readonly string[],
	directiveLines: CodeBlockSourcePreparation['directiveLines']
): CodeBlockSourcePreparation {
	const prepared = prepareSourceLines(code);
	const parsedMemoryLineByInstructionLine = new Map<number, CompilerASTLine>();
	const parsedCallableLineBySourceLine = new Map<number, CompilerASTLine>();
	for (const sourceLine of prepared.lines) {
		const instruction = sourceLine.line.trimStart().split(/[\s;]/, 1)[0] ?? '';
		const isMemoryDeclaration =
			isMemoryDeclarationInstructionName(instruction) || isReferenceSlotInstruction(instruction);
		const isCallableDeclaration = instruction === 'fn&' || instruction === 'function';
		if (!isMemoryDeclaration && !isCallableDeclaration) continue;
		const parsed = parseLine(sourceLine.line, sourceLine.lineNumber);
		if (!parsed.ok) continue;
		if (isMemoryDeclaration) parsedMemoryLineByInstructionLine.set(sourceLine.lineNumber, parsed.value);
		if (isCallableDeclaration) parsedCallableLineBySourceLine.set(sourceLine.lineNumber, parsed.value);
	}

	return {
		...prepared,
		directiveLines,
		parsedCallableLineBySourceLine: code.map((_, sourceLineIndex) =>
			parsedCallableLineBySourceLine.get(sourceLineIndex)
		),
		parsedMemoryLineBySourceLine: prepared.instructionLineBySourceLine.map(instructionLineNumber =>
			instructionLineNumber === undefined ? undefined : parsedMemoryLineByInstructionLine.get(instructionLineNumber)
		),
	};
}

/** Keep the editor's entry table authoritative, including empty previously declared entries. */
export function rememberEntry(project: ProjectLevel, block: EditorCodeBlock): void {
	if (supportsExecutionEntry(block) && block.entry !== undefined && !project.entries.includes(block.entry)) {
		project.entries = [...project.entries, block.entry];
	}
}

/** Refresh source-owned metadata without clearing the last valid position during incomplete edits. */
export function refreshBlockSourceMetadata(block: EditorCodeBlock, longArguments?: ReadonlyMap<string, string>): void {
	const { records, directiveLines } = prepareRuntimeDirectives(block.code, longArguments);
	block.sourcePreparation = prepareBlockSource(block.code, directiveLines);
	if (block.focus.kind === 'source') {
		const [row, col] = clampSourcePosition(block.code, block.focus.row, block.focus.col);
		block.focus.row = row;
		block.focus.col = col;
	}
	block.parsedDirectives = records;
	if (isProjectGroupCodeBlock(block)) updateProjectGroupMemoryExposureDeclarations(block);
	block.tabStopsByLine = getTabStopsByLine(block.code.length, block.parsedDirectives);
	const previousName = block.name;
	block.name = getCodeBlockNameFromSource(block.code);
	if (block.childLevel !== undefined && block.name !== previousName) {
		updateProjectLevelPath(block.childLevel, createChildProjectGroupPath(block.projectPath, block.name));
	}
	const position = parsePositionDirective(block.parsedDirectives);
	if (position) {
		block.gridX = position.x;
		block.gridY = position.y;
	}
	block.blockType = block.childLevel ? 'group' : getCodeBlockTypeFromSource(block.code);
	// Unknown source may be an incomplete module rather than a conversion. Keep its
	// last entry until the user finishes declaring a non-execution block.
	if (supportsExecutionEntry(block)) {
		block.entry ??= 'main';
	} else if (block.blockType !== 'unknown') {
		block.entry = undefined;
	}
	block.hideAfterSourceLineIndex = getHideDirectiveValidation(block).hideAfterSourceLineIndex;
}

/** Prepare newly attached source trees and remember their execution entries. */
export function prepareProjectSourceMetadata(
	project: ProjectLevel,
	blocks: readonly EditorCodeBlock[],
	longArguments: ReadonlyMap<string, string>
): void {
	for (const block of blocks) {
		refreshBlockSourceMetadata(block, longArguments);
		rememberEntry(project, block);
		if (block.childLevel) prepareProjectSourceMetadata(block.childLevel, block.childLevel.blocks, longArguments);
	}
}
