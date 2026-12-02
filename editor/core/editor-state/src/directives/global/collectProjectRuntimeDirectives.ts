import type { CodeError, EditorCodeBlock, EditorConfigEntry, EditorMode } from '@8f4e/editor-state-types';
import { createProjectModuleId, type ProjectGroupPath } from '@8f4e/language-spec';
import { isLongDirectiveArgumentReference } from '../longDirectiveArguments';

export interface RuntimeDirectiveSource {
	block: Pick<EditorCodeBlock, 'parsedDirectives' | 'projectPath' | 'creationIndex' | 'name' | 'blockType'>;
	groupPath: ProjectGroupPath | undefined;
}

/** Collect core-owned project directives in the caller's source and spatial order. */
export function collectProjectRuntimeDirectives(sources: RuntimeDirectiveSource[]) {
	const configEntries: EditorConfigEntry[] = [];
	const errors: CodeError[] = [];
	let initialMode: EditorMode | undefined;
	let seenMode = false;

	for (const { block, groupPath } of sources) {
		for (const { name, args, sourceLineIndex } of block.parsedDirectives) {
			const codeBlockId = block.creationIndex;
			const missingReference = args.find(isLongDirectiveArgumentReference);
			if (missingReference !== undefined) {
				errors.push({
					lineNumber: sourceLineIndex,
					message: `Unknown directive argument ${missingReference}`,
					codeBlockId,
				});
				continue;
			}
			if (name === 'config') {
				if (args.length !== 2) {
					errors.push({
						lineNumber: sourceLineIndex,
						message: '@config requires exactly 2 arguments: <path> <value>',
						codeBlockId,
					});
					continue;
				}
				const [path, value] = args;
				const moduleId =
					block.blockType === 'module' && block.name ? createProjectModuleId(block.projectPath, block.name) : undefined;
				configEntries.push({ path, value, groupPath, sourceLineIndex, codeBlockId, ...(moduleId ? { moduleId } : {}) });
			} else if (name === 'mode') {
				if (seenMode) {
					initialMode = undefined;
					errors.push({
						lineNumber: sourceLineIndex,
						message: '@mode may be declared only once per project',
						codeBlockId,
					});
					continue;
				}
				seenMode = true;
				const [mode] = args;
				if (args.length !== 1 || (mode !== 'edit' && mode !== 'view')) {
					errors.push({
						lineNumber: sourceLineIndex,
						message: '@mode requires exactly 1 argument: edit or view',
						codeBlockId,
					});
					continue;
				}
				initialMode = mode;
			}
		}
	}

	return { initialMode, configEntries, errors };
}
