import type { CodeBlockLayoutContext, EditorCodeBlock, EditorLayoutRegistry, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';

/** Prepare block data when layout or an explicitly selected state value changes.
 * Data changes refresh the current view without automatically invalidating its geometry.
 * Source-owned requests run only during layout settling, not data refreshes.
 */
export function subscribeToBlockPreparation<T>(
	store: Pick<StateManager<State>, 'getState' | 'subscribe' | 'unsubscribe'>,
	layout: EditorLayoutRegistry,
	selector: string,
	{
		request,
		settled,
	}: {
		request?: (context: CodeBlockLayoutContext) => T;
		settled: (context: CodeBlockLayoutContext, requested?: T) => void;
	}
): () => void {
	const requestedByBlock = new WeakMap<EditorCodeBlock, T>();
	const prepare = (context: CodeBlockLayoutContext) => {
		if (request) settled(context, requestedByBlock.get(context.codeBlock));
		else settled(context);
	};
	const refresh = () => {
		const state = store.getState();
		if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
		for (const codeBlock of state.project.activeLevel.blocks) prepare({ codeBlock, state });
	};
	const unsubscribeLayout = layout.subscribe({
		request: request && (context => requestedByBlock.set(context.codeBlock, request(context))),
		settled: prepare,
	});
	store.subscribe(selector, refresh);
	return () => {
		store.unsubscribe(selector, refresh);
		unsubscribeLayout();
	};
}
