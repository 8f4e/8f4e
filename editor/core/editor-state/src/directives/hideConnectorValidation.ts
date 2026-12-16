import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { isMemoryDeclarationInstructionName, isReferenceSlotInstruction } from '@8f4e/language-spec';
import { parseLine } from '@8f4e/tokenizer';

export const MISPLACED_HIDE_DIRECTIVE_MESSAGE = '@hide must follow all connector declarations';

type HideDirectiveBlock = Pick<
	EditorCodeBlock,
	'blockType' | 'parsedDirectives' | 'sourcePreparation' | 'projectEntryExposures' | 'projectMemoryExposures'
>;

interface HideDirectiveValidation {
	hideAfterSourceLineIndex?: number;
	diagnostic?: { sourceLineIndex: number; message: string };
}

function isMemoryConnector(
	line: NonNullable<EditorCodeBlock['sourcePreparation']['parsedMemoryLineBySourceLine'][number]>
) {
	if (isReferenceSlotInstruction(line.instruction)) return true;
	if (!isMemoryDeclarationInstructionName(line.instruction)) return false;

	const isPointer = line.instruction.includes('*');
	if (isPointer && line.instruction.endsWith('[]')) {
		const elementCount = line.arguments[1];
		if (elementCount?.type === 'literal' && elementCount.value === 0) return false;
	}
	if (isPointer) return true;

	const name = line.arguments[0];
	return name?.type !== 'identifier' || !name.value.startsWith('_');
}

function getCallableDeclarationRows(block: HideDirectiveBlock): number[] {
	const declarationRows: number[] = [];
	for (const sourceLine of block.sourcePreparation.lines) {
		const instruction = sourceLine.line.trimStart().split(/[\s;]/, 1)[0] ?? '';
		if (instruction !== 'fn&' && !(block.blockType === 'function' && instruction === 'function')) continue;
		const parsed = parseLine(sourceLine.line, sourceLine.lineNumber);
		if (parsed.ok && parsed.value.instruction === instruction) declarationRows.push(sourceLine.lineNumber);
	}
	return declarationRows;
}

/** Validate the first active @hide against source rows that own editor connectors. */
export function getHideDirectiveValidation(block: HideDirectiveBlock): HideDirectiveValidation {
	const directive = block.parsedDirectives.find(record => record.name === 'hide' && record.args.length === 0);
	if (!directive) return {};

	const connectorRows = [
		...block.sourcePreparation.parsedMemoryLineBySourceLine.flatMap((line, sourceLineIndex) =>
			line && isMemoryConnector(line) ? [sourceLineIndex] : []
		),
		...(block.projectMemoryExposures ?? []).map(exposure => exposure.lineNumber),
		...(block.projectEntryExposures ?? []).map(exposure => exposure.lineNumber),
		...getCallableDeclarationRows(block),
	];
	const lastConnectorRow = connectorRows.reduce((lastRow, row) => Math.max(lastRow, row), -1);

	if (directive.sourceLineIndex < lastConnectorRow) {
		return {
			diagnostic: {
				sourceLineIndex: directive.sourceLineIndex,
				message: MISPLACED_HIDE_DIRECTIVE_MESSAGE,
			},
		};
	}

	return { hideAfterSourceLineIndex: directive.sourceLineIndex };
}
