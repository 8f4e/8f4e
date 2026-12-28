import type { EditorConfigLeafValue, State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { resolveConfigSource } from './resolveConfigSource';

/** Read an exact resolved leaf. Pending binary declarations have no value until the provider supplies bytes. */
export function resolveConfigValue(
	state: Pick<State, 'editorConfigSources'>,
	groupPath: ProjectGroupPath,
	path: string
): EditorConfigLeafValue | undefined {
	return resolveConfigSource(state, groupPath, path)?.value;
}
