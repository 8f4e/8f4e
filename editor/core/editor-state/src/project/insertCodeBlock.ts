import type { EditorCodeBlock, ProjectTransactions, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { insertCodeBlocks } from './insertCodeBlocks';

/** Insert one block with automatic entry assignment; returns its settled handle, or undefined if no block is inserted. */
export function insertCodeBlock(
	store: Pick<StateManager<State>, 'getState'> & { projectTransactions: ProjectTransactions },
	{ x, y, code }: { x: number; y: number; code: string[] }
): EditorCodeBlock | undefined {
	const state = store.getState();
	if (state.editorMode !== 'edit') return;
	return insertCodeBlocks(store, {
		x,
		y,
		blocks: [{ code, gridCoordinates: { x: 0, y: 0 } }],
	})[0];
}
