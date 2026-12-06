import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { expandLongDirectiveArguments } from '../../directives/longDirectiveArguments';

/**
 * Represents a code block in the portable source batch.
 * This is a simplified representation with only the essential data needed for serialization.
 */
export interface SerializedCodeBlock {
	readonly code: readonly string[];
	gridCoordinates: { x: number; y: number };
	entry?: string;
	childLevel?: { readonly entries: readonly string[]; blocks: SerializedCodeBlock[] };
}

function createSerializedCodeBlock(
	block: EditorCodeBlock,
	origin: { x: number; y: number },
	longArguments: ReadonlyMap<string, string>
): SerializedCodeBlock {
	return {
		code: expandLongDirectiveArguments(block.code, longArguments),
		gridCoordinates: {
			x: block.gridX - origin.x,
			y: block.gridY - origin.y,
		},
		entry: block.entry,
		childLevel: block.childLevel
			? {
					entries: block.childLevel.entries,
					blocks: block.childLevel.blocks.map(child => createSerializedCodeBlock(child, { x: 0, y: 0 }, longArguments)),
				}
			: undefined,
	};
}

/**
 * Serializes code blocks and recursively owned project-group slices into a portable source batch.
 * Grid coordinates are relative to the anchor block.
 *
 * @param codeBlocks - Array of code blocks to copy from the same rendered project slice
 * @param anchorBlock - The block to use as the reference point (0,0)
 * @param longArguments - The project-owned argument bucket, used to restore original arguments
 * @returns Portable block sources with their relative positions
 */
export function serializeCodeBlocks(
	codeBlocks: EditorCodeBlock[],
	anchorBlock: EditorCodeBlock,
	longArguments: ReadonlyMap<string, string>
): SerializedCodeBlock[] {
	return codeBlocks.map(block =>
		createSerializedCodeBlock(block, { x: anchorBlock.gridX, y: anchorBlock.gridY }, longArguments)
	);
}
