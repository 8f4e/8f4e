import type { CodeError, EditorCodeBlock, ProjectLevel, State } from '@8f4e/editor-state-types';
import { walkProjectBlocks } from '../project/tree';

function targetsBlock(error: CodeError, block: EditorCodeBlock) {
	return error.codeBlockId === block.creationIndex && error.projectPath === block.projectPath;
}

export default function getCodeBlockErrors(state: State, codeBlock: EditorCodeBlock) {
	return Object.values(state.codeErrors)
		.flat()
		.filter(
			(error): error is CodeError & { lineNumber: number } =>
				error.lineNumber !== undefined && targetsBlock(error, codeBlock)
		);
}

/** Find a diagnostic's current source block and valid source line. */
export function findCodeErrorLocation(
	project: ProjectLevel,
	error: CodeError
): { codeBlock: EditorCodeBlock; lineNumber: number } | undefined {
	const { lineNumber } = error;
	if (error.codeBlockId === undefined || lineNumber === undefined) return;
	for (const block of walkProjectBlocks(project)) {
		if (targetsBlock(error, block) && lineNumber >= 0 && lineNumber < block.code.length)
			return { codeBlock: block, lineNumber };
	}
}
