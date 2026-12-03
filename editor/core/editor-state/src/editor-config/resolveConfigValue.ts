import type { EditorConfig, EditorConfigValue, State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';

export function readConfigPath(config: EditorConfig | undefined, path: string): EditorConfigValue | undefined {
	let current: EditorConfigValue | undefined = config;
	for (const part of path.split('.')) {
		if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) return undefined;
		current = (current as Record<string, EditorConfigValue>)[part];
	}
	return current;
}

/** Read an effective config value in the owning group, or the global configuration for a global path. */
export function resolveConfigValue(
	state: Pick<State, 'editorConfig' | 'editorConfigByGroupPath'>,
	groupPath: ProjectGroupPath,
	path: string
): EditorConfigValue | undefined {
	const scoped = state.editorConfigByGroupPath[groupPath];
	return readConfigPath(scoped, path) ?? readConfigPath(state.editorConfig, path);
}
