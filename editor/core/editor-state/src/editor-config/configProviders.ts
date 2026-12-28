import type {
	CodeError,
	EditorConfigEntry,
	EditorConfigProvider,
	EditorConfigProviderEntry,
	EditorConfigProviderSource,
	EditorConfigSource,
	RegisterEditorConfigProvider,
	SetEditorConfigValue,
	State,
} from '@8f4e/editor-state-types';
import { createProjectModuleId, type ProjectGroupPath } from '@8f4e/language-spec';
import { walkProjectBlocks } from '../project/tree';
import { resolveConfigSource } from './resolveConfigSource';

export type ProvidedConfigEntry = Omit<EditorConfigEntry, 'value'> &
	EditorConfigProviderEntry &
	Pick<EditorConfigSource, 'providerId' | 'writable'> & {
		/** Level containing the block. A group declaration's `groupPath` is the group itself, not its parent. */
		projectPath: ProjectGroupPath;
	};

export function collectProviderEntries(
	source: EditorConfigProviderSource,
	providers: ReadonlyMap<string, EditorConfigProvider>
) {
	const { block, groupPath } = source;
	const moduleId =
		block.blockType === 'module' && block.name ? createProjectModuleId(block.projectPath, block.name) : undefined;
	const entries: ProvidedConfigEntry[] = [];
	const errors: CodeError[] = [];
	for (const [providerId, provider] of providers) {
		const result = provider.collect(source);
		for (const entry of result.entries) {
			entries.push({
				...entry,
				providerId,
				writable: provider.write !== undefined && !block.readOnly,
				diagnosticLabel: provider.diagnosticLabel,
				groupPath,
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				...(moduleId ? { moduleId } : {}),
			});
		}
		for (const { sourceLineIndex, message } of result.errors ?? []) {
			errors.push({
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				lineNumber: sourceLineIndex,
				message,
			});
		}
	}
	// Providers share the same spatial/line-order precedence as ordinary source edits.
	entries.sort((first, second) => first.sourceLineIndex - second.sourceLineIndex);
	return { entries, errors };
}

export function createConfigProviderRegistry(state: State) {
	const providers = new Map<string, EditorConfigProvider>();
	const register = (
		id: string,
		provider: EditorConfigProvider,
		refreshConfig: () => void
	): ReturnType<RegisterEditorConfigProvider> => {
		if (providers.has(id)) throw new Error(`Editor config provider '${id}' is already registered`);
		providers.set(id, provider);
		refreshConfig();
		return {
			refresh: refreshConfig,
			dispose: () => {
				if (providers.get(id) !== provider) return;
				providers.delete(id);
				refreshConfig();
			},
		};
	};
	const setValue: SetEditorConfigValue = (groupPath, path, value) => {
		const source = resolveConfigSource(state, groupPath, path);
		if (!source?.writable || source.value === value) return false;
		const provider = providers.get(source.providerId);
		if (!provider?.write) return false;
		for (const block of walkProjectBlocks(state.project.rootLevel)) {
			if (block.creationIndex === source.codeBlockId) return provider.write(block, source, value);
		}
		return false;
	};
	return { providers: providers as ReadonlyMap<string, EditorConfigProvider>, register, setValue };
}
