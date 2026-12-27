import type { CodeError, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';

/** Publish an owner's ordered diagnostics and remove its entry when disposed. */
export function createCodeErrorContribution(store: Pick<StateManager<State>, 'getState' | 'set'>, id: string) {
	const state = store.getState();
	return {
		update(errors: CodeError[]) {
			const previous = state.codeErrors[id];
			if (
				previous &&
				previous.length === errors.length &&
				errors.every((error, index) => {
					const old = previous[index];
					return (
						error.codeBlockId === old.codeBlockId &&
						error.projectPath === old.projectPath &&
						error.lineNumber === old.lineNumber &&
						error.message === old.message
					);
				})
			)
				return;
			store.set(`codeErrors.${id}`, errors);
		},
		dispose() {
			if (state.codeErrors[id] === undefined) return;
			const remaining = { ...state.codeErrors };
			delete remaining[id];
			store.set('codeErrors', remaining);
		},
	};
}
