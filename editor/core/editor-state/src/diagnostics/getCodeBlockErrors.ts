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

/** Find the current source block of a diagnostic by identity. */
export function findCodeErrorBlock(project: ProjectLevel, error: CodeError): EditorCodeBlock | undefined {
	if (error.codeBlockId === undefined) return;
	for (const block of walkProjectBlocks(project)) {
		if (block.creationIndex === error.codeBlockId) return block;
	}
}
