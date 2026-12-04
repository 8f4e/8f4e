import type {
	EditorConfigProvider,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	ProjectLevel,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { resolveEditorConfigEntries } from '../../editor-config/resolveConfigEntries';
import compareCodeBlocksByPosition from '../../project/blocks/compareCodeBlocksByPosition';
import { isGeneratedEnvironmentBlock } from '../../project/generatedEnvironment';
import deepEqual from '../../utils/deepEqual';
import { collectProjectRuntimeDirectives, type RuntimeDirectiveSource } from './collectProjectRuntimeDirectives';

function collectDirectiveSources(level: ProjectLevel): RuntimeDirectiveSource[] {
	return level.blocks
		.filter(block => !isGeneratedEnvironmentBlock(block))
		.sort(compareCodeBlocksByPosition)
		.flatMap(block => {
			if (!block.childLevel) return [{ block, groupPath: level.path }];
			return [{ block, groupPath: block.childLevel.path }, ...collectDirectiveSources(block.childLevel)];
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
function resolveProjectDirectives(
	store: Pick<StateManager<State>, 'getState' | 'set'>,
	schemas: EditorConfigSchemaContributionRegistry,
	providers: ReadonlyMap<string, EditorConfigProvider>,
	binaryCache: Map<string, Uint8Array | undefined>
): EditorMode | undefined {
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
	} = resolveEditorConfigEntries(configEntries, schemas, binaryCache);
	const nextErrors = [...errors, ...configErrors];

	if (!deepEqual(nextEditorConfig, state.editorConfig)) {
		store.set('editorConfig', nextEditorConfig);
	}
	if (!deepEqual(configByGroupPath, state.editorConfigByGroupPath)) {
		store.set('editorConfigByGroupPath', configByGroupPath);
	}
	if (!deepEqual(sources, state.editorConfigSources)) {
		store.set('editorConfigSources', sources);
	}

	if (!deepEqual(nextErrors, state.codeErrors['runtime-directives'])) {
		store.set('codeErrors.runtime-directives', nextErrors);
	}
	return initialMode;
}

/** Keeps config resolution caches private to one editor installation. */
export default function createProjectDirectiveResolver() {
	const binaryCache = new Map<string, Uint8Array | undefined>();
	return (
		store: Pick<StateManager<State>, 'getState' | 'set'>,
		schemas: EditorConfigSchemaContributionRegistry,
		providers: ReadonlyMap<string, EditorConfigProvider>
	) => resolveProjectDirectives(store, schemas, providers, binaryCache);
}
