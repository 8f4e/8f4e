import type { EditorConfigSchemaContributionRegistry, EditorMode, ProjectLevel, State } from '@8f4e/editor-state-types';
import { type ProjectGroupPath, ROOT_PROJECT_GROUP_PATH } from '@8f4e/language-spec';
import type { StateManager } from '@8f4e/state-manager';
import { resolveEditorConfigEntries } from '../../editor-config/resolveConfigEntries';
import compareCodeBlocksByPosition from '../../project/blocks/compareCodeBlocksByPosition';
import { isGeneratedEnvironmentBlock } from '../../project/generatedEnvironment';
import deepEqual from '../../utils/deepEqual';
import { collectProjectRuntimeDirectives, type RuntimeDirectiveSource } from './collectProjectRuntimeDirectives';

function collectDirectiveSources(
	level: ProjectLevel,
	groupPath: ProjectGroupPath | undefined
): RuntimeDirectiveSource[] {
	return level.blocks
		.filter(block => !isGeneratedEnvironmentBlock(block))
		.sort(compareCodeBlocksByPosition)
		.flatMap(block => {
			if (!block.childLevel) return [{ block, groupPath }];
			// A group declaration belongs to its own scope; incomplete scopes do not alias the root.
			const childPath = groupPath !== undefined && block.name ? block.childLevel.path : undefined;
			return [{ block, groupPath: childPath }, ...collectDirectiveSources(block.childLevel, childPath)];
		});
}

/**
 * Resolve project configuration and mode after source metadata has been refreshed.
 *
 * Scans the complete recursive project tree in spatial order for `; @<name>` runtime directives and
 * updates global and group-scoped configuration, returning the initial mode for project replacement. The rendered project slice
 * is intentionally ignored so navigating into a project group cannot change global configuration.
 *
 * Conflicting directive values are written to `state.codeErrors['runtime-directives']`.
 */
export default function resolveProjectDirectives(
	store: Pick<StateManager<State>, 'getState' | 'set'>,
	schemas: EditorConfigSchemaContributionRegistry
): EditorMode | undefined {
	const state = store.getState();
	const root = state.project.rootLevel;
	// The generated environment depends on resolved configuration, never the reverse.
	const directiveSources = collectDirectiveSources(root, ROOT_PROJECT_GROUP_PATH);
	const { initialMode, configEntries, errors } = collectProjectRuntimeDirectives(directiveSources);
	const {
		config: nextEditorConfig,
		configByGroupPath,
		errors: configErrors,
	} = resolveEditorConfigEntries(configEntries, schemas);
	const nextErrors = [...errors, ...configErrors];

	if (!deepEqual(nextEditorConfig, state.editorConfig)) {
		store.set('editorConfig', nextEditorConfig);
	}
	if (!deepEqual(configByGroupPath, state.editorConfigByGroupPath)) {
		store.set('editorConfigByGroupPath', configByGroupPath);
	}

	if (!deepEqual(nextErrors, state.codeErrors['runtime-directives'])) {
		store.set('codeErrors.runtime-directives', nextErrors);
	}
	return initialMode;
}
