import type { EditorPlugin } from '@8f4e/editor-core';
import { logError, serializeToProject } from '@8f4e/editor-state';
import type { ProjectObjectModel } from '@8f4e/language-spec';

function newProjectId() {
	return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

/** The session project ID survives edits and reloads but changes on every project replacement. */
export function createSessionPersistencePlugin({
	storage,
	storageKey,
	restoreOnStartup,
}: {
	storage: Pick<Storage, 'getItem' | 'setItem'>;
	storageKey: string;
	restoreOnStartup: boolean;
}): EditorPlugin & { getProjectId: () => string } {
	let projectId: string;
	return {
		id: 'session-persistence',
		getProjectId: () => projectId,
		setup: ({ store, events }) => {
			const state = store.getState();
			let restoringId: string | undefined;
			const replaceProject = () => {
				projectId = restoringId ?? newProjectId();
				restoringId = undefined;
			};
			replaceProject();
			events.on('projectWillReplace', replaceProject);
			const save = () => {
				const saved = JSON.stringify({ ...serializeToProject(state), sessionProjectId: projectId });
				try {
					storage.setItem(storageKey, saved);
				} catch (error) {
					logError(state, `Failed to save editor session: ${String(error)}`);
				}
			};
			const initialize = () => {
				let restoreFailed = false;
				if (restoreOnStartup) {
					try {
						const saved = storage.getItem(storageKey);
						if (saved !== null) {
							const session: (ProjectObjectModel & { sessionProjectId?: string }) | null = JSON.parse(saved);
							if (session !== null) {
								const { sessionProjectId, ...project } = session;
								// Older sessions may still have the removed root source field.
								if ('code' in project && Array.isArray(project.code) && project.code.length > 0)
									throw new Error('Root project source must be inside document blocks');
								if (typeof sessionProjectId === 'string' && sessionProjectId) restoringId = sessionProjectId;
								events.dispatch('loadProject', { project });
							}
						}
					} catch (error) {
						restoringId = undefined;
						restoreFailed = true;
						logError(state, `Failed to restore editor session: ${String(error)}`);
					}
				}

				store.subscribe('projectChange', save);
				if (!restoreFailed) save();
			};
			events.on('prepareInitialProject', initialize);
			return () => {
				events.off('projectWillReplace', replaceProject);
				events.off('prepareInitialProject', initialize);
				store.unsubscribe('projectChange', save);
			};
		},
	};
}
