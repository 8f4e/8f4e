import type { EditorPluginContext } from '@8f4e/editor-core';
import { dispatchFocusedGapKeyDown, tryEnterGapFocus } from '@8f4e/editor-state';

/** Route widget keys independently of source editing and editor mode. */
export function handleGapKeydown(event: KeyboardEvent, { store, events }: EditorPluginContext): boolean {
	if (event.defaultPrevented) return false;
	const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
	if (!dispatchFocusedGapKeyDown(store, events, { key, altKey, ctrlKey, metaKey, shiftKey })) {
		if (ctrlKey || metaKey || (key !== 'ArrowUp' && key !== 'ArrowDown')) return false;
		const block = store.getState().project.activeLevel.selectedBlock;
		if (!block || !tryEnterGapFocus(store, block, key === 'ArrowUp' ? 'up' : 'down')) return false;
	}
	event.preventDefault();
	return true;
}
