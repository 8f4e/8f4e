import type {
	CodeError,
	EditorConfig,
	EditorConfigEntry,
	EditorConfigValidator,
	EditorConfigValidatorRegistry,
} from '@8f4e/editor-state-types';
import { setEditorConfigPath } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

/** Resolve valid entries in source order and report invalid entries from the same pass. */
export function resolveEditorConfigEntries(
	entries: EditorConfigEntry[],
	registry: EditorConfigValidatorRegistry
): { config: EditorConfig; errors: CodeError[] } {
	const config: EditorConfig = {};
	const errors: CodeError[] = [];
	const validators = Object.values(registry).filter((validator): validator is EditorConfigValidator =>
		Boolean(validator)
	);
	let knownPaths: string[] | undefined;

	for (const entry of entries) {
		const validator = validators.find(validator => validator.matches(entry.path));
		let message: string | undefined;
		if (validator) {
			message = validator.validate(entry);
		} else {
			knownPaths ??= validators.flatMap(validator => validator.knownPaths);
			message = `@config: unknown config path '${entry.path}'${formatDidYouMeanSuffix(entry.path, knownPaths)}`;
		}

		if (message) {
			errors.push({ lineNumber: entry.sourceLineIndex, message, codeBlockId: entry.codeBlockId });
			continue;
		}

		setEditorConfigPath(config, entry.path, validator?.parse?.(entry) ?? entry.value);
	}

	return { config, errors };
}
