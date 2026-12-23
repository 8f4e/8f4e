import type { EditorCodeBlock, ProjectGroupCodeBlock } from '@8f4e/editor-state-types';

export function isProjectGroupCodeBlock(block: EditorCodeBlock): block is ProjectGroupCodeBlock {
	return block.childLevel !== undefined;
}
