import type { EditorCodeBlock, EventDispatcher, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import type { LayoutCoordinator } from './blockLayoutCoordinator';
import { updateCursorY } from './updateCursorY';

export default function trackBlockLayout(
	store: StateManager<State>,
	events: EventDispatcher,
	coordinator: LayoutCoordinator
): () => void {
	const state = store.getState();
	const refreshBlockLayouts = coordinator.refreshBlocks;

	const refreshCurrentProjectLayout = () => {
		coordinator.refreshProject(state.project.activeLevel);
	};

	let previousLevel = state.project.activeLevel;
	let previousSelection = previousLevel.selectedBlock;
	const onActiveLevelUpdated = () => {
		const level = state.project.activeLevel;
		const selection = level.selectedBlock;
		const levelChanged = level !== previousLevel;
		if (!levelChanged && selection === previousSelection) return;

		const outgoingSelection = previousSelection;
		previousLevel = level;
		previousSelection = selection;
		// Fold the outgoing selection and expand the incoming one before publishing either layout.
		coordinator.batch(() => {
			const changedBlocks = [outgoingSelection, levelChanged ? undefined : selection];
			refreshBlockLayouts(changedBlocks.filter((block): block is EditorCodeBlock => block !== undefined));
			if (levelChanged) refreshCurrentProjectLayout();
		});
	};

	const updateSelectedCursor = () => {
		const block = state.project.activeLevel.selectedBlock;
		if (block) updateCursorY(block, state.viewport.hGrid);
	};

	const onLayoutContributionsChanged = ({ codeBlock }: { codeBlock?: EditorCodeBlock }) => {
		if (codeBlock) {
			refreshBlockLayouts([codeBlock]);
		} else refreshCurrentProjectLayout();
	};

	events.on('codeBlockLayoutContributionsChanged', onLayoutContributionsChanged);
	events.on('gridSizeChanged', refreshCurrentProjectLayout);
	store.subscribe('project.activeLevel', onActiveLevelUpdated);
	store.subscribe('project.activeLevel.selectedBlock.cursor', updateSelectedCursor);
	return () => {
		events.off('codeBlockLayoutContributionsChanged', onLayoutContributionsChanged);
		events.off('gridSizeChanged', refreshCurrentProjectLayout);
		store.unsubscribe('project.activeLevel', onActiveLevelUpdated);
		store.unsubscribe('project.activeLevel.selectedBlock.cursor', updateSelectedCursor);
	};
}
