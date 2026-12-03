import type { State } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { walkProjectBlocks } from '../project/tree';

/** Find the current authored directive behind a resolved group-local or global config path. */
export function resolveConfigSource(state: State, groupPath: ProjectGroupPath, path: string) {
	const scoped = state.editorConfigSources.byGroupPath[groupPath];
	const source =
		(scoped && Object.hasOwn(scoped, path) ? scoped[path] : undefined) ??
		(Object.hasOwn(state.editorConfigSources.global, path) ? state.editorConfigSources.global[path] : undefined);
	if (!source) return;
	for (const codeBlock of walkProjectBlocks(state.project.rootLevel)) {
		if (codeBlock.creationIndex !== source.codeBlockId) continue;
		const directive = codeBlock.parsedDirectives.find(
			record => record.name === 'config' && record.sourceLineIndex === source.sourceLineIndex
		);
		if (directive) return { codeBlock, directive, value: source.value };
		return;
	}
}
