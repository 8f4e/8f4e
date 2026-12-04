import type { CodeError, EditorPlugin } from '@8f4e/editor-core';
import {
	isLongDirectiveArgumentReference,
	matchRuntimeDirectives,
	resolveConfigValue,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { isConstantName } from '@8f4e/tokenizer';

function getByteLength(value: string): number | undefined {
	try {
		return atob(value).length;
	} catch {
		return undefined;
	}
}

/** Publishes the byte size of a binary config value as a group-local compiler constant. */
export const configSizePlugin: EditorPlugin = {
	id: 'config-size',
	setup: ({ store }) => {
		const state = store.getState();
		let lengths = new Map<string, number | undefined>();
		let constantsSignature = '{}';

		function sync() {
			const nextLengths = new Map<string, number | undefined>();
			const contributions: Record<ProjectGroupPath, string[]> = {};
			const errors: CodeError[] = [];
			for (const block of walkProjectBlocks(state.project.rootLevel)) {
				const groupPath = block.childLevel?.path ?? block.projectPath;
				for (const { args, sourceLineIndex } of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'size' }])) {
					const [path, name] = args;
					if (args.some(isLongDirectiveArgumentReference)) continue;
					const report = (message: string) =>
						errors.push({ codeBlockId: block.creationIndex, lineNumber: sourceLineIndex, message });
					if (args.length !== 2 || !isConstantName(name)) {
						report('@size requires a config path and a constant name.');
						continue;
					}
					const value = resolveConfigValue(state, groupPath, path);
					if (typeof value !== 'string' && !(value instanceof Uint8Array)) {
						report(
							value === undefined
								? `@size: unknown config path '${path}'.`
								: `@size: config '${path}' must be a base64 string or binary data.`
						);
						continue;
					}
					if (typeof value === 'string' && !nextLengths.has(value)) {
						nextLengths.set(value, lengths.has(value) ? lengths.get(value) : getByteLength(value));
					}
					const length = typeof value === 'string' ? nextLengths.get(value) : value.byteLength;
					if (length === undefined) {
						report(`@size: config '${path}' is not valid base64.`);
						continue;
					}
					(contributions[groupPath] ??= ['; Config byte sizes']).push(`const ${name} ${length}`);
				}
			}
			lengths = nextLengths;
			const signature = JSON.stringify(contributions);
			if (constantsSignature !== signature) {
				constantsSignature = signature;
				store.set('envConstantContributions.configSize', contributions);
			}
			if (JSON.stringify(state.codeErrors['config-size'] ?? []) !== JSON.stringify(errors)) {
				store.set('codeErrors.config-size', errors);
			}
		}

		store.subscribe('editorConfigSources', sync);
		store.subscribe('projectChange', sync);
		sync();
		return () => {
			store.unsubscribe('editorConfigSources', sync);
			store.unsubscribe('projectChange', sync);
			const constants = { ...state.envConstantContributions };
			delete constants.configSize;
			store.set('envConstantContributions', constants);
			const errors = { ...state.codeErrors };
			delete errors['config-size'];
			store.set('codeErrors', errors);
			lengths.clear();
		};
	},
};
