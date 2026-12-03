import { type EventDispatcher, INPUT_LAYERS, type InternalPointerEvent, type State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';

/** Keep transient gap focus tied to the selected block and its current settled layout. */
export function registerGapFocus(store: StateManager<State>, events: EventDispatcher): () => void {
	const state = store.getState();
	const clear = () => {
		if (state.focusedGap !== undefined) store.set('focusedGap', undefined);
	};
	const reconcile = () => {
		if (state.focusedGap === undefined) return;
		const block = state.project.activeLevel.selectedBlock;
		if (!block?.gaps.some(gap => gap.focusTarget === state.focusedGap)) clear();
	};
	const onPointerDown = ({ x, y }: InternalPointerEvent) => {
		if (state.focusedGap === undefined) return;
		const block = state.project.activeLevel.selectedBlock;
		const gap = block?.gaps.find(gap => gap.focusTarget === state.focusedGap);
		if (block && gap) {
			const relativeX = x + state.viewport.x - block.x;
			const relativeY = y + state.viewport.y - block.y;
			const top = gap.startGridRow * state.viewport.hGrid;
			if (
				relativeX >= 0 &&
				relativeX < block.width &&
				relativeY >= top &&
				relativeY < top + gap.heightInRows * state.viewport.hGrid
			)
				return;
		}
		clear();
	};
	// Cursor changes also include selection and active-level replacement.
	store.subscribe('project.activeLevel.selectedBlock.cursor', clear);
	store.subscribe('editorMode', clear);
	events.on('projectWillReplace', clear);
	events.on('codeBlockLayoutsChanged', reconcile);
	events.on('pointerdown', onPointerDown, { capture: true, layer: INPUT_LAYERS.codeBlock });
	return () => {
		store.unsubscribe('project.activeLevel.selectedBlock.cursor', clear);
		store.unsubscribe('editorMode', clear);
		events.off('projectWillReplace', clear);
		events.off('codeBlockLayoutsChanged', reconcile);
		events.off('pointerdown', onPointerDown);
	};
}
