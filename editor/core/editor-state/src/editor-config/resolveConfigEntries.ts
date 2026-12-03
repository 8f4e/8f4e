import type {
	CodeError,
	EditorConfig,
	EditorConfigByGroupPath,
	EditorConfigEntry,
	EditorConfigPrimitiveValue,
	EditorConfigSchemaContribution,
	EditorConfigSchemaContributionRegistry,
	EditorConfigSource,
	EditorConfigSources,
	JSONSchemaLike,
} from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { isUnderConfigRoot } from './registerConfigSchemas';
import { readConfigPath } from './resolveConfigValue';
import {
	collectSchemaConfigPaths,
	getSchemaForConfigPath,
	parseSchemaConfigValue,
	validateSchemaConfigValue,
} from './schemaValidator';
import { setEditorConfigPath } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

type Resolution = { value: EditorConfigPrimitiveValue } | { message: string };

/** Only keep origins that still supply the final value after spatial last-write-wins resolution. */
function effectiveSources(config: EditorConfig, sources: Map<string, EditorConfigSource>) {
	return Object.fromEntries([...sources].filter(([path, source]) => readConfigPath(config, path) === source.value));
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
): {
	config: EditorConfig;
	configByGroupPath: EditorConfigByGroupPath;
	sources: EditorConfigSources;
	errors: CodeError[];
} {
	const config: EditorConfig = {};
	const scopedConfigs = new Map<ProjectGroupPath, EditorConfig>();
	const globalSources = new Map<string, EditorConfigSource>();
	const scopedSources = new Map<ProjectGroupPath, Map<string, EditorConfigSource>>();
	const errors: CodeError[] = [];
	const contributions = Object.values(registry).filter(
		(contribution): contribution is EditorConfigSchemaContribution => contribution !== undefined
	);
	let allPaths: string[] | undefined;

	const resolveEntry = (
		entry: EditorConfigEntry,
		contribution: EditorConfigSchemaContribution | undefined
	): Resolution => {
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
		const contribution = contributions.find(({ root }) => isUnderConfigRoot(entry.path, root));
		const resolved = resolveEntry(entry, contribution);
		if ('message' in resolved) {
			errors.push({ lineNumber: entry.sourceLineIndex, message: resolved.message, codeBlockId: entry.codeBlockId });
		} else if (contribution?.scope === 'group') {
			const scoped = scopedConfigs.get(entry.groupPath) ?? {};
			setEditorConfigPath(scoped, entry.path, resolved.value);
			scopedConfigs.set(entry.groupPath, scoped);
			const sources = scopedSources.get(entry.groupPath) ?? new Map<string, EditorConfigSource>();
			sources.set(entry.path, {
				codeBlockId: entry.codeBlockId,
				sourceLineIndex: entry.sourceLineIndex,
				value: resolved.value,
			});
			scopedSources.set(entry.groupPath, sources);
		} else {
			setEditorConfigPath(config, entry.path, resolved.value);
			globalSources.set(entry.path, {
				codeBlockId: entry.codeBlockId,
				sourceLineIndex: entry.sourceLineIndex,
				value: resolved.value,
			});
		}
	}

	return {
		config,
		configByGroupPath: Object.fromEntries(scopedConfigs),
		sources: {
			global: effectiveSources(config, globalSources),
			byGroupPath: Object.fromEntries(
				[...scopedSources].map(([path, sources]) => [path, effectiveSources(scopedConfigs.get(path)!, sources)])
			),
		},
		errors,
	};
}
