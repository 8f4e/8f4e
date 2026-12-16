import type {
	CodeError,
	EditorCodeBlock,
	EditorConfigProvider,
	EditorMode,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { collectProviderEntries, type ProvidedConfigEntry } from '../../editor-config/configProviders';
import { isLongDirectiveArgumentReference } from '../directiveRecords';
import { getHideDirectiveValidation } from '../hideConnectorValidation';

export interface RuntimeDirectiveSource {
	block: Pick<
		EditorCodeBlock,
		| 'parsedDirectives'
		| 'projectPath'
		| 'creationIndex'
		| 'name'
		| 'blockType'
		| 'readOnly'
		| 'sourcePreparation'
		| 'projectEntryExposures'
		| 'projectMemoryExposures'
	>;
	groupPath: ProjectGroupPath;
}

/** Collect core-owned project directives and provider values in spatial order. */
export function collectProjectRuntimeDirectives(
	sources: RuntimeDirectiveSource[],
	providers: ReadonlyMap<string, EditorConfigProvider>
) {
	const configEntries: ProvidedConfigEntry[] = [];
	const errors: CodeError[] = [];
	let initialMode: EditorMode | undefined;
	let seenMode = false;

	for (const { block, groupPath } of sources) {
		const directives: ParsedDirectiveRecord[] = [];
		const blockErrors: CodeError[] = [];
		const hideValidation = getHideDirectiveValidation(block);
		if (hideValidation.diagnostic) {
			blockErrors.push({
				lineNumber: hideValidation.diagnostic.sourceLineIndex,
				message: hideValidation.diagnostic.message,
				codeBlockId: block.creationIndex,
			});
		}
		for (const directive of block.parsedDirectives) {
			const { name, args, sourceLineIndex } = directive;
			const codeBlockId = block.creationIndex;
			const missingReference = args.find(isLongDirectiveArgumentReference);
			if (missingReference !== undefined) {
				blockErrors.push({
					lineNumber: sourceLineIndex,
					message: `Unknown directive argument ${missingReference}`,
					codeBlockId,
				});
				continue;
			}
			directives.push(directive);
			if (name === 'mode') {
				if (seenMode) {
					initialMode = undefined;
					blockErrors.push({
						lineNumber: sourceLineIndex,
						message: '@mode may be declared only once per project',
						codeBlockId,
					});
					continue;
				}
				seenMode = true;
				const [mode] = args;
				if (args.length !== 1 || (mode !== 'edit' && mode !== 'view')) {
					blockErrors.push({
						lineNumber: sourceLineIndex,
						message: '@mode requires exactly 1 argument: edit or view',
						codeBlockId,
					});
					continue;
				}
				initialMode = mode;
			}
		}
		const collected = collectProviderEntries({ block, groupPath, directives }, providers);
		configEntries.push(...collected.entries);
		blockErrors.push(...collected.errors);
		errors.push(...blockErrors.sort((first, second) => first.lineNumber! - second.lineNumber!));
	}

	return { initialMode, configEntries, errors };
}
