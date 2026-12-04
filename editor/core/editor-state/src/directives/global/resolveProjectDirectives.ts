import type {
	EditorConfigProvider,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	ProjectLevel,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { createCodeErrorContribution } from '../../diagnostics/createCodeErrorContribution';
import { createEditorConfigResolver } from '../../editor-config/resolveConfigEntries';
import compareCodeBlocksByPosition from '../../project/blocks/compareCodeBlocksByPosition';
import { isGeneratedEnvironmentBlock } from '../../project/generatedEnvironment';
import { getDirectiveGroupPath } from '../../project/tree';
import deepEqual from '../../utils/deepEqual';
import { collectProjectRuntimeDirectives, type RuntimeDirectiveSource } from './collectProjectRuntimeDirectives';

function collectDirectiveSources(level: ProjectLevel): RuntimeDirectiveSource[] {
	return level.blocks
		.filter(block => !isGeneratedEnvironmentBlock(block))
		.sort(compareCodeBlocksByPosition)
		.flatMap(block => {
			const source = { block, groupPath: getDirectiveGroupPath(block) };
			return block.childLevel ? [source, ...collectDirectiveSources(block.childLevel)] : [source];
		});
}

export default function createProjectDirectiveResolver(store: Pick<StateManager<State>, 'getState' | 'set'>) {
	const resolveEditorConfigEntries = createEditorConfigResolver();
	const diagnostics = createCodeErrorContribution(store, 'runtime-directives');
	/**
	 * Resolve project configuration and mode after source metadata has been refreshed.
	 *
	 * Scans the complete recursive project tree in spatial order for `; @<name>` runtime directives and
	 * updates global and group-scoped configuration, returning the initial mode for project replacement. The rendered project slice
	 * is intentionally ignored so navigating into a project group cannot change global configuration.
	 *
	 * Conflicting directive values are written to `state.codeErrors['runtime-directives']`.
	 * Reports whether resolved config or provider provenance changed.
	 */
	return function resolveProjectDirectives(
		schemas: EditorConfigSchemaContributionRegistry,
		providers: ReadonlyMap<string, EditorConfigProvider>
	): { initialMode: EditorMode | undefined; configChanged: boolean } {
		const state = store.getState();
		const root = state.project.rootLevel;
		// The generated environment depends on resolved configuration, never the reverse.
		const directiveSources = collectDirectiveSources(root);
		const { initialMode, configEntries, errors } = collectProjectRuntimeDirectives(directiveSources, providers);
		const {
			config: nextEditorConfig,
			configByGroupPath,
			sources,
			errors: configErrors,
		} = resolveEditorConfigEntries(configEntries, schemas);
		const nextErrors = [...errors, ...configErrors];

		let configChanged = false;
		if (!deepEqual(nextEditorConfig, state.editorConfig)) {
			store.set('editorConfig', nextEditorConfig);
			configChanged = true;
		}
		if (!deepEqual(configByGroupPath, state.editorConfigByGroupPath)) {
			store.set('editorConfigByGroupPath', configByGroupPath);
			configChanged = true;
		}
		if (!deepEqual(sources, state.editorConfigSources)) {
			store.set('editorConfigSources', sources);
			configChanged = true;
		}

		diagnostics.update(nextErrors);
		return { initialMode, configChanged };
	};
}
