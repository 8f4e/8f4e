import type {
	CodeError,
	EditorConfig,
	EditorConfigEntry,
	EditorConfigSchemaContribution,
	EditorConfigSchemaContributionRegistry,
	EditorConfigValue,
	JSONSchemaLike,
} from '@8f4e/editor-state-types';
import {
	collectSchemaConfigPaths,
	getSchemaForConfigPath,
	parseSchemaConfigValue,
	validateSchemaConfigValue,
} from './schemaValidator';
import { setEditorConfigPath } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

type Resolution = { value: EditorConfigValue } | { message: string };

function isUnderRoot(path: string, root: string): boolean {
	return path === root || path.startsWith(`${root}.`);
}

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
	const contributions: EditorConfigSchemaContribution[] = [];
	const fallbacks: EditorConfigSchemaContribution[] = [];
	for (const [id, contribution] of Object.entries(registry)) {
		if (contribution) (id.startsWith('builtin:') ? fallbacks : contributions).push(contribution);
	}
	let contributedPaths: string[] | undefined;
	let allPaths: string[] | undefined;

	const resolveEntry = (entry: EditorConfigEntry): Resolution => {
		let claimedRoot = false;
		for (const contribution of contributions) {
			const { root, schema } = contribution;
			if (!isUnderRoot(entry.path, root)) continue;
			claimedRoot = true;
			const entrySchema = getSchemaForConfigPath(root, schema, entry.path);
			if (entrySchema) return resolveValue(entry, contribution, entrySchema);
			if (schema.type === 'object' && !schema.properties && schema.additionalProperties !== false) {
				return { value: entry.value };
			}
		}

		// Host and plugin roots own their whole namespace, including unknown paths inside it.
		if (claimedRoot) return unknownPath(entry.path, (contributedPaths ??= getKnownPaths(contributions)));

		const fallback = fallbacks.find(({ root }) => isUnderRoot(entry.path, root));
		if (fallback) {
			const schema = getSchemaForConfigPath(fallback.root, fallback.schema, entry.path);
			return schema
				? resolveValue(entry, fallback, schema)
				: unknownPath(entry.path, collectSchemaConfigPaths(fallback.root, fallback.schema));
		}

		allPaths ??= [...(contributedPaths ??= getKnownPaths(contributions)), ...getKnownPaths(fallbacks)];
		return unknownPath(entry.path, allPaths);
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
