import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import { isMemoryDeclarationInstructionName, isReferenceSlotInstruction } from '@8f4e/language-spec';
import { getCallablePorts } from '../compiler-metadata/getCallablePorts';
import { getMemoryPortsForCodeBlock } from '../memory/getMemoryPortsForCodeBlock';
import { isProjectGroupCodeBlock } from '../project/blocks/isProjectGroupCodeBlock';

export const MISPLACED_HIDE_DIRECTIVE_MESSAGE = '@hide must follow all connector declarations';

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

function getSourceConnectorRows(block: EditorCodeBlock): number[] {
	const rows = new Set<number>();
	if (block.blockType === 'module' || block.blockType === 'function') {
		for (const [sourceLineIndex, line] of block.sourcePreparation.parsedMemoryLineBySourceLine.entries()) {
			if (!line || !isMemoryConnector(line)) continue;
			const ownerRow = block.sourcePreparation.instructionLineBySourceLine[sourceLineIndex];
			if (ownerRow !== undefined) rows.add(ownerRow);
		}
		for (const line of block.sourcePreparation.parsedCallableLineBySourceLine) {
			if (!line) continue;
			if (
				(block.blockType === 'module' && line.instruction === 'fn&') ||
				(block.blockType === 'function' && line.instruction === 'function')
			) {
				rows.add(line.lineNumber);
			}
		}
	}
	if (isProjectGroupCodeBlock(block)) {
		for (const exposure of block.projectMemoryExposures) rows.add(exposure.lineNumber);
		for (const exposure of block.projectEntryExposures) rows.add(exposure.lineNumber);
	}
	return [...rows];
}

function getAcceptedConnectorRows(block: EditorCodeBlock, state: State): number[] {
	const memoryPorts = getMemoryPortsForCodeBlock(block, state);
	const callablePorts = getCallablePorts(block, state);
	return [...memoryPorts.inputs, ...memoryPorts.outputs, ...callablePorts.inputs, ...callablePorts.outputs].map(
		port => port.lineNumber
	);
}

/** Validate @hide against source declarations before compilation, then accepted visible connector rows. */
export function getHideDirectiveValidation(block: EditorCodeBlock, state?: State): HideDirectiveValidation {
	const directive = block.parsedDirectives.find(record => record.name === 'hide' && record.args.length === 0);
	if (!directive) return {};

	const hasCurrentCompilerResult =
		state !== undefined && state.compiler.result.inputRevision === state.compilerInputRevision;
	const connectorRows = hasCurrentCompilerResult
		? getAcceptedConnectorRows(block, state)
		: getSourceConnectorRows(block);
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
