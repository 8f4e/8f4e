import type { EditorConfigLeafValue, State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { resolveConfigSource } from './resolveConfigSource';

/** Read an exact resolved leaf value in the owning group, or the global configuration for a global path. */
export function resolveConfigValue(
	state: Pick<State, 'editorConfigSources'>,
	groupPath: ProjectGroupPath,
	path: string
): EditorConfigLeafValue | undefined {
	return resolveConfigSource(state, groupPath, path)?.value;
}
