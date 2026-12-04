import type { State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';

/** Read the effective value and its provider metadata, including whether it can be written. */
export function resolveConfigSource(
	state: Pick<State, 'editorConfigSources'>,
	groupPath: ProjectGroupPath,
	path: string
) {
	const scoped = state.editorConfigSources.byGroupPath[groupPath];
	return (
		(scoped && Object.hasOwn(scoped, path) ? scoped[path] : undefined) ??
		(Object.hasOwn(state.editorConfigSources.global, path) ? state.editorConfigSources.global[path] : undefined)
	);
}
