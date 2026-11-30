import type {
	CodeError,
	EditorConfig,
	EditorConfigEntry,
	EditorConfigSchemaContribution,
	EditorConfigSchemaContributionRegistry,
	EditorConfigValue,
	JSONSchemaLike,
} from '@8f4e/editor-state-types';
import { isUnderConfigRoot } from './registerConfigSchemas';
import {
	collectSchemaConfigPaths,
	getSchemaForConfigPath,
	parseSchemaConfigValue,
	validateSchemaConfigValue,
} from './schemaValidator';
import { setEditorConfigPath } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

type Resolution = { value: EditorConfigValue } | { message: string };

function resolveValue(
	entry: EditorConfigEntry,
	contribution: EditorConfigSchemaContribution,
	schema: JSONSchemaLike
): Resolution {
	const message = contribution.validateValue?.(entry, schema) || validateSchemaConfigValue(entry, schema);
	return message ? { message } : { value: parseSchemaConfigValue(entry.value, schema, entry) };
}

function getKnownPaths(contributions: EditorConfigSchemaContribution[]): string[] {
	return [...new Set(contributions.flatMap(({ root, schema }) => collectSchemaConfigPaths(root, schema)))];
}

function unknownPath(path: string, knownPaths: string[]): Resolution {
	return { message: `@config: unknown config path '${path}'${formatDidYouMeanSuffix(path, knownPaths)}` };
}

/** Resolve valid entries in source order and report invalid entries from the same pass. */
export function resolveEditorConfigEntries(
	entries: EditorConfigEntry[],
	registry: EditorConfigSchemaContributionRegistry
): { config: EditorConfig; errors: CodeError[] } {
	const config: EditorConfig = {};
	const errors: CodeError[] = [];
	const contributions = Object.values(registry).filter(
		(contribution): contribution is EditorConfigSchemaContribution => contribution !== undefined
	);
	let allPaths: string[] | undefined;

	const resolveEntry = (entry: EditorConfigEntry): Resolution => {
		const contribution = contributions.find(({ root }) => isUnderConfigRoot(entry.path, root));
		if (!contribution) {
			allPaths ??= getKnownPaths(contributions);
			return unknownPath(entry.path, allPaths);
		}

		const { root, schema } = contribution;
		const entrySchema = getSchemaForConfigPath(root, schema, entry.path);
		if (entrySchema) return resolveValue(entry, contribution, entrySchema);
		if (schema.type === 'object' && !schema.properties && schema.additionalProperties !== false) {
			return { value: entry.value };
		}
		return unknownPath(entry.path, collectSchemaConfigPaths(root, schema));
	};

	for (const entry of entries) {
		const resolved = resolveEntry(entry);
		if ('message' in resolved) {
			errors.push({ lineNumber: entry.sourceLineIndex, message: resolved.message, codeBlockId: entry.codeBlockId });
		} else {
			setEditorConfigPath(config, entry.path, resolved.value);
		}
	}

	return { config, errors };
}
