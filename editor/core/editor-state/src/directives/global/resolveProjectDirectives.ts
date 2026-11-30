import type {
	EditorCodeBlock,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { resolveEditorConfigEntries } from '../../editor-config/resolveConfigEntries';
import compareCodeBlocksByPosition from '../../project/blocks/compareCodeBlocksByPosition';
import deepEqual from '../../utils/deepEqual';
import { resolveGlobalEditorDirectives } from './resolveGlobalEditorDirectives';

function collectProjectCodeBlocks(codeBlocks: EditorCodeBlock[]): EditorCodeBlock[] {
	return [...codeBlocks]
		.sort(compareCodeBlocksByPosition)
		.flatMap(block => [block, ...(block.childLevel ? collectProjectCodeBlocks(block.childLevel?.blocks) : [])]);
}

/**
 * Resolve global editor directives after source metadata has been refreshed.
 *
 * Scans the complete recursive project tree in spatial order for global `; @<name>` editor directives and
 * updates project configuration and returns the initial mode for project replacement. The rendered project slice
 * is intentionally ignored so navigating into a project group cannot change global configuration.
 *
 * Conflicting directive values are written to `state.codeErrors['editor-directives']`.
 */
export default function resolveProjectDirectives(
	store: Pick<StateManager<State>, 'getState' | 'set'>,
	schemas: EditorConfigSchemaContributionRegistry,
	environment: EditorCodeBlock | undefined
): EditorMode | undefined {
	const state = store.getState();
	const root = state.project.rootLevel;
	// The generated environment depends on resolved configuration, never the reverse.
	const projectCodeBlocks = collectProjectCodeBlocks(root.blocks.filter(block => block !== environment));
	const { initialMode, configEntries, errors } = resolveGlobalEditorDirectives(projectCodeBlocks);
	const { config: nextEditorConfig, errors: configErrors } = resolveEditorConfigEntries(configEntries, schemas);
	const nextErrors = [...errors, ...configErrors];

	if (!deepEqual(nextEditorConfig, state.editorConfig)) {
		store.set('editorConfig', nextEditorConfig);
	}

	if (!deepEqual(nextErrors, state.codeErrors['editor-directives'])) {
		store.set('codeErrors.editor-directives', nextErrors);
	}
	return initialMode;
}
