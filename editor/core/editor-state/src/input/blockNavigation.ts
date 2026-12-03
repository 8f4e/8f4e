import type {
	Direction,
	EditorCodeBlock,
	EventDispatcher,
	NavigateCodeBlockEvent,
	SourceCaret,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { setSourceCaret } from '../layout/sourceCaret';
import gridRowToDisplayRow from '../layout/text-geometry/gridRowToDisplayRow';
import centerViewportOnCodeBlockCursor from '../viewport/centerViewportOnCodeBlockCursor';
import updateViewport from '../viewport/updateViewport';
import findClosestCodeBlockInDirection from './findClosestCodeBlockInDirection';
import { restoreSourceFocus } from './gapFocus';

function alignTargetBlockCursorForHorizontalNavigation(
	store: StateManager<State>,
	sourceBlock: EditorCodeBlock,
	sourceCaret: SourceCaret,
	targetBlock: EditorCodeBlock
): void {
	const state = store.getState();
	const sourceAbsoluteCursorY = sourceBlock.y + sourceCaret.y;
	const targetRelativeCursorY = sourceAbsoluteCursorY - targetBlock.y;
	const targetPhysicalRow = Math.max(Math.floor(targetRelativeCursorY / state.viewport.hGrid), 0);
	const targetDisplayRow = gridRowToDisplayRow(targetPhysicalRow, targetBlock.gaps);
	setBlockCursorToDisplayRow(store, targetBlock, targetDisplayRow, sourceCaret.col);
}

function setBlockCursorToDisplayRow(
	store: StateManager<State>,
	block: EditorCodeBlock,
	displayRow: number,
	sourceCol: number
): void {
	const displayModel = block.displayModel;
	const maxDisplayRow = Math.max(displayModel.lines.length - 1, 0);
	const boundedDisplayRow = Math.min(Math.max(displayRow, 0), maxDisplayRow);
	const targetSourceLineIndex = displayModel.lines[boundedDisplayRow]?.sourceLineIndex ?? 0;

	setSourceCaret(store, targetSourceLineIndex, Math.min(sourceCol, block.code[targetSourceLineIndex]?.length ?? 0));
}

function moveSelectionToCurrentBlockVerticalEdge(
	store: StateManager<State>,
	block: EditorCodeBlock,
	caret: SourceCaret,
	direction: 'up' | 'down'
): boolean {
	const state = store.getState();
	const displayModel = block.displayModel;
	const maxDisplayRow = Math.max(displayModel.lines.length - 1, 0);
	const physicalRow = Math.max(Math.floor(caret.y / state.viewport.hGrid), 0);
	const currentDisplayRow = gridRowToDisplayRow(physicalRow, block.gaps);
	const edgeDisplayRow = direction === 'up' ? 0 : maxDisplayRow;

	if (currentDisplayRow === edgeDisplayRow) {
		return false;
	}

	setBlockCursorToDisplayRow(store, block, edgeDisplayRow, caret.col);
	return true;
}

function alignTargetBlockCursorForVerticalNavigation(
	store: StateManager<State>,
	sourceCaret: SourceCaret,
	targetBlock: EditorCodeBlock,
	direction: 'up' | 'down'
): void {
	const displayModel = targetBlock.displayModel;
	const maxDisplayRow = Math.max(displayModel.lines.length - 1, 0);
	const targetDisplayRow = direction === 'up' ? maxDisplayRow : 0;

	setBlockCursorToDisplayRow(store, targetBlock, targetDisplayRow, sourceCaret.col);
}

/**
 * Navigates to a code block in the specified direction.
 * This is a reusable helper that handles both keyboard and automated navigation.
 *
 * @param store - The editor state manager
 * @param direction - The direction to navigate
 * @param events - The event dispatcher
 * @returns {boolean} true if navigation to a different block occurred, false if no block is selected or the target is the same as the current block
 */
export function navigateToCodeBlockInDirection(
	store: StateManager<State>,
	direction: Direction,
	events: EventDispatcher
): boolean {
	const state = store.getState();
	// Only proceed if a code block is currently selected
	if (!state.project.activeLevel.selectedBlock) {
		return false;
	}

	// Get the current viewport's code blocks
	const codeBlocks = state.project.activeLevel.blocks;
	const currentBlock = state.project.activeLevel.selectedBlock;
	const sourceCaret = restoreSourceFocus(store, currentBlock);

	// Find the closest code block in the specified direction
	if (
		(direction === 'up' || direction === 'down') &&
		moveSelectionToCurrentBlockVerticalEdge(store, currentBlock, sourceCaret, direction)
	) {
		const { x, y } = centerViewportOnCodeBlockCursor(state.viewport, currentBlock);
		updateViewport(state, x, y, events, 'navigation');
		return true;
	}

	const targetBlock = findClosestCodeBlockInDirection(codeBlocks, currentBlock, direction);

	// If we found a different block, select it and center viewport on it
	if (targetBlock !== currentBlock) {
		store.set('project.activeLevel.selectedBlock', targetBlock);

		if (direction === 'left' || direction === 'right') {
			alignTargetBlockCursorForHorizontalNavigation(store, currentBlock, sourceCaret, targetBlock);
		} else {
			alignTargetBlockCursorForVerticalNavigation(store, sourceCaret, targetBlock, direction);
		}

		const { x, y } = centerViewportOnCodeBlockCursor(state.viewport, targetBlock);
		updateViewport(state, x, y, events, 'navigation');
		return true;
	}

	return false;
}

/**
 * Jumps to a specific code block by its creation index.
 *
 * Resolves the target block using creationIndex.
 * If the block is found, selects it and centers the viewport on it.
 *
 * @param store - The editor state manager
 * @param creationIndex - The stable runtime identifier of the target block
 * @param events - The event dispatcher
 * @returns {boolean} true if the block was found and jumped to, false otherwise
 */
export function jumpToCodeBlock(
	store: Pick<StateManager<State>, 'getState' | 'set'>,
	creationIndex: number,
	events: EventDispatcher
): boolean {
	const state = store.getState();
	const codeBlocks = state.project.activeLevel.blocks;

	const targetBlock = codeBlocks.find(block => block.creationIndex === creationIndex);

	// If we found a block, select it and center viewport on it
	if (targetBlock) {
		const currentBlock = state.project.activeLevel.selectedBlock;
		if (currentBlock) restoreSourceFocus(store, currentBlock);
		store.set('project.activeLevel.selectedBlock', targetBlock);
		const { x, y } = centerViewportOnCodeBlockCursor(state.viewport, targetBlock);
		updateViewport(state, x, y, events, 'navigation');
		return true;
	}

	// Block not found - no-op
	return false;
}

/**
 * Code block directional navigation effect.
 *
 * Listens for navigateCodeBlock events to enable navigation between code blocks.
 * When a navigateCodeBlock event is received with a direction,
 * this effect will:
 * - Find the closest code block in the specified direction
 * - Select that code block
 * - Center the viewport on the newly selected block
 *
 * If no code block is selected, the effect does nothing.
 *
 * @param store - The editor state manager
 * @param events - The event dispatcher
 */
export default function registerBlockNavigation(store: StateManager<State>, events: EventDispatcher): () => void {
	const onNavigateCodeBlock = (event: NavigateCodeBlockEvent) => {
		navigateToCodeBlockInDirection(store, event.direction, events);
	};

	// Register the abstract navigation event handler
	events.on('navigateCodeBlock', onNavigateCodeBlock);
	return () => events.off('navigateCodeBlock', onNavigateCodeBlock);
}
