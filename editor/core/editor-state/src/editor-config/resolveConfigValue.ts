import type { EditorConfigValue, State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { readConfigPath } from './configPath';

/** Read an effective config value in the owning group, or the global configuration for a global path. */
export function resolveConfigValue(
	state: Pick<State, 'editorConfig' | 'editorConfigByGroupPath'>,
	groupPath: ProjectGroupPath,
	path: string
): EditorConfigValue | undefined {
	const scoped = state.editorConfigByGroupPath[groupPath];
	return readConfigPath(scoped, path) ?? readConfigPath(state.editorConfig, path);
}
