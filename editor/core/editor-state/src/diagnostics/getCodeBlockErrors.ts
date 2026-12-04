import type { CodeError, EditorCodeBlock, ProjectLevel, State } from '@8f4e/editor-state-types';
import { walkProjectBlocks } from '../project/tree';

export default function getCodeBlockErrors(state: State, codeBlock: EditorCodeBlock) {
	return Object.values(state.codeErrors)
		.flat()
		.filter(
			(error): error is CodeError & { lineNumber: number } =>
				error.lineNumber !== undefined && error.codeBlockId === codeBlock.creationIndex
		);
}

/** Find a diagnostic's current source block and valid source line. */
export function findCodeErrorLocation(
	project: ProjectLevel,
	{ codeBlockId, lineNumber }: CodeError
): { codeBlock: EditorCodeBlock; lineNumber: number } | undefined {
	if (codeBlockId === undefined || lineNumber === undefined) return;
	for (const block of walkProjectBlocks(project)) {
		if (block.creationIndex === codeBlockId && lineNumber >= 0 && lineNumber < block.code.length)
			return { codeBlock: block, lineNumber };
	}
}
