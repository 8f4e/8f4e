import type { CodeError, EditorPlugin } from '@8f4e/editor-core';
import {
	createCodeErrorContribution,
	getDirectiveGroupPath,
	matchRuntimeDirectives,
	resolveConfigSource,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { isConstantName } from '@8f4e/tokenizer';

/** Publishes the byte size of a binary config value as a group-local compiler constant. */
export const configSizePlugin: EditorPlugin = {
	id: 'config-size',
	setup: ({ store, events }) => {
		const state = store.getState();
		const diagnostics = createCodeErrorContribution(store, 'config-size');

		function sync() {
			const contributions: Record<ProjectGroupPath, string[]> = {};
			const errors: CodeError[] = [];
			for (const block of walkProjectBlocks(state.project.rootLevel)) {
				const groupPath = getDirectiveGroupPath(block);
				for (const { args, sourceLineIndex } of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'size' }])) {
					const [path, name] = args;
					const report = (message: string) =>
						errors.push({
							codeBlockId: block.creationIndex,
							projectPath: block.projectPath,
							lineNumber: sourceLineIndex,
							message,
						});
					if (args.length !== 2 || !isConstantName(name)) {
						report('@size requires a config path and a constant name.');
						continue;
					}
					const source = resolveConfigSource(state, groupPath, path);
					const value = source?.value;
					const size = source?.pending ? 0 : value instanceof Uint8Array ? value.byteLength : undefined;
					if (size === undefined) {
						report(
							value === undefined
								? `@size: unknown config path '${path}'.`
								: `@size: config '${path}' must be binary data.`
						);
						continue;
					}
					(contributions[groupPath] ??= ['; Config byte sizes']).push(`const ${name} ${size}`);
				}
			}
			if (JSON.stringify(state.envConstantContributions.configSize ?? {}) !== JSON.stringify(contributions)) {
				store.set('envConstantContributions.configSize', contributions);
			}
			diagnostics.update(errors);
		}

		events.on('projectDirectivesChanged', sync);
		sync();
		return () => {
			events.off('projectDirectivesChanged', sync);
			const constants = { ...state.envConstantContributions };
			delete constants.configSize;
			store.set('envConstantContributions', constants);
			diagnostics.dispose();
		};
	},
};
