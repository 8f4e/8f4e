import type { EditorPluginContext } from '@8f4e/editor-core';
import { createCodeErrorContribution, walkProjectBlocks } from '@8f4e/editor-state';
import type { CodeError } from '@8f4e/editor-state-types';
import { readScopeDirectives } from '../helpers/data';

/** Report unsupported rates from source, independently of compiler readiness and widget layout. */
export function registerScopeErrors(store: EditorPluginContext['store']): () => void {
	const state = store.getState();
	const diagnostics = createCodeErrorContribution(store, 'scope');
	const refresh = () => {
		const errors: CodeError[] = [];
		for (const block of walkProjectBlocks(state.project.rootLevel)) {
			for (const diagnostic of readScopeDirectives(block.parsedDirectives).diagnostics) {
				errors.push({
					codeBlockId: block.creationIndex,
					projectPath: block.projectPath,
					...diagnostic,
				});
			}
		}
		diagnostics.update(errors);
	};
	store.subscribe('projectChange', refresh);
	refresh();

	return () => {
		store.unsubscribe('projectChange', refresh);
		diagnostics.dispose();
	};
}
