import type { RegisterEditorConfigSchemas, State } from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';

export function isUnderConfigRoot(path: string, root: string): boolean {
	return path === root || path.startsWith(`${root}.`);
}

/** Publish only complete registrations; an overlap does not replace the current owner. */
export function createConfigSchemaRegistrar(
	store: Pick<StateManager<State>, 'getState' | 'set'>
): RegisterEditorConfigSchemas {
	return contributions => {
		const next = new Map(Object.entries(store.getState().editorConfigSchemaContributions));
		const registeredIds: string[] = [];
		for (const [id, contribution] of Object.entries(contributions)) {
			if (!contribution) continue;
			if (next.has(id)) throw new Error(`Editor config schema ID '${id}' is already registered`);
			for (const [ownerId, existing] of next) {
				if (
					existing &&
					(isUnderConfigRoot(contribution.root, existing.root) || isUnderConfigRoot(existing.root, contribution.root))
				) {
					throw new Error(
						`Cannot register editor config schema '${id}' for '${contribution.root}': it overlaps '${existing.root}', already owned by '${ownerId}'`
					);
				}
			}
			next.set(id, contribution);
			registeredIds.push(id);
		}
		if (registeredIds.length === 0) return () => {};
		store.set('editorConfigSchemaContributions', Object.fromEntries(next));

		let registered = true;
		return () => {
			if (!registered) return;
			registered = false;
			const remaining = new Map(Object.entries(store.getState().editorConfigSchemaContributions));
			for (const id of registeredIds) remaining.delete(id);
			store.set('editorConfigSchemaContributions', Object.fromEntries(remaining));
		};
	};
}
