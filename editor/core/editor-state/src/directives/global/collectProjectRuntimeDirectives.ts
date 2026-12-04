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

export interface RuntimeDirectiveSource {
	block: Pick<
		EditorCodeBlock,
		'parsedDirectives' | 'projectPath' | 'creationIndex' | 'name' | 'blockType' | 'readOnly'
	>;
	groupPath: ProjectGroupPath;
}

/** Collect the contribution of one authored block, independently of project order. */
export function collectBlockRuntimeDirectives(
	{ block, groupPath }: RuntimeDirectiveSource,
	providers: ReadonlyMap<string, EditorConfigProvider>
) {
	const directives: ParsedDirectiveRecord[] = [];
	const sourceErrors: CodeError[] = [];
	const modes: { mode: EditorMode | undefined; sourceLineIndex: number }[] = [];
	const codeBlockId = block.creationIndex;
	for (const directive of block.parsedDirectives) {
		const { name, args, sourceLineIndex } = directive;
		const missingReference = args.find(isLongDirectiveArgumentReference);
		if (missingReference !== undefined) {
			sourceErrors.push({
				lineNumber: sourceLineIndex,
				message: `Unknown directive argument ${missingReference}`,
				codeBlockId,
			});
			continue;
		}
		directives.push(directive);
		if (name === 'mode') {
			const [value] = args;
			modes.push({
				mode: args.length === 1 && (value === 'edit' || value === 'view') ? value : undefined,
				sourceLineIndex,
			});
		}
	}
	const { entries: configEntries, errors: providerErrors } = collectProviderEntries(
		{ block, groupPath, directives },
		providers
	);
	return { codeBlockId, modes, configEntries, sourceErrors, providerErrors };
}

export type BlockRuntimeDirectiveContribution = ReturnType<typeof collectBlockRuntimeDirectives>;

/** Merge cached authored contributions in spatial order, including project-wide mode conflicts. */
export function mergeProjectRuntimeDirectives(contributions: Iterable<BlockRuntimeDirectiveContribution>) {
	const configEntries: ProvidedConfigEntry[] = [];
	const errors: CodeError[] = [];
	let initialMode: EditorMode | undefined;
	let seenMode = false;

	for (const contribution of contributions) {
		const { codeBlockId, modes, sourceErrors, providerErrors } = contribution;
		const blockErrors = [...sourceErrors];
		for (const { mode, sourceLineIndex } of modes) {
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
			initialMode = mode;
			if (mode === undefined) {
				blockErrors.push({
					lineNumber: sourceLineIndex,
					message: '@mode requires exactly 1 argument: edit or view',
					codeBlockId,
				});
			}
		}
		configEntries.push(...contribution.configEntries);
		blockErrors.push(...providerErrors);
		errors.push(...blockErrors.sort((first, second) => first.lineNumber! - second.lineNumber!));
	}

	return { initialMode, configEntries, errors };
}
