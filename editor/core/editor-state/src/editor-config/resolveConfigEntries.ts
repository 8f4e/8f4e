import type {
	CodeError,
	EditorConfig,
	EditorConfigSchemaContribution,
	EditorConfigSchemaContributionRegistry,
	EditorConfigSource,
	EditorConfigSources,
	EditorConfigValue,
} from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import isPlainObject from '../utils/isPlainObject';
import type { ProvidedConfigEntry } from './configProviders';
import { isUnderConfigRoot } from './registerConfigSchemas';
import {
	collectSchemaConfigPaths,
	decodeBinaryConfig,
	getSchemaForConfigPath,
	resolveSchemaConfigValue,
	type SchemaConfigValueResolution,
} from './schemaValidator';
import { setEditorConfigPath } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

function readConfigPath(config: EditorConfig, path: string): EditorConfigValue | undefined {
	let current: EditorConfigValue | undefined = config;
	for (const part of path.split('.')) {
		if ((!isPlainObject(current) && !Array.isArray(current)) || !Object.hasOwn(current, part)) return undefined;
		current = (current as Record<string, EditorConfigValue>)[part];
	}
	return current;
}

/** Only keep origins that still supply the final value after spatial last-write-wins resolution. */
function effectiveSources(config: EditorConfig, sources: Map<string, EditorConfigSource>) {
	return Object.fromEntries([...sources].filter(([path, source]) => readConfigPath(config, path) === source.value));
}

interface ConfigScope {
	/** Temporary nested values establish precedence when a leaf overlaps a descendant path. */
	config: EditorConfig;
	sources: Map<string, EditorConfigSource>;
}

function createScope(): ConfigScope {
	return { config: {}, sources: new Map() };
}

function getKnownPaths(contributions: EditorConfigSchemaContribution[]): string[] {
	return [...new Set(contributions.flatMap(({ root, schema }) => collectSchemaConfigPaths(root, schema)))];
}

function unknownPath(entry: ProvidedConfigEntry, knownPaths: string[]): SchemaConfigValueResolution {
	return {
		message: `${entry.diagnosticLabel}: unknown config path '${entry.path}'${formatDidYouMeanSuffix(entry.path, knownPaths)}`,
	};
}

/** Own config resolution and its decoding cache for one editor installation. */
export function createEditorConfigResolver() {
	const binaryCache = new Map<string, Uint8Array | undefined>();
	/** Resolve valid entries in source order and report invalid entries from the same pass. */
	return function resolveEditorConfigEntries(
		entries: ProvidedConfigEntry[],
		registry: EditorConfigSchemaContributionRegistry
	): {
		config: EditorConfig;
		sources: EditorConfigSources;
		errors: CodeError[];
	} {
		const global = createScope();
		// Undefined selects global config; the empty group path still has its own scope.
		const scopes = new Map<ProjectGroupPath | undefined, ConfigScope>([[undefined, global]]);
		const errors: CodeError[] = [];
		const contributions = Object.values(registry).filter(
			(contribution): contribution is EditorConfigSchemaContribution => contribution !== undefined
		);
		let allPaths: string[] | undefined;
		const activeBinaryValues = new Set<string>();
		const decodeBinary = (value: string) => {
			activeBinaryValues.add(value);
			if (!binaryCache.has(value)) binaryCache.set(value, decodeBinaryConfig(value));
			return binaryCache.get(value);
		};

		const resolveEntry = (
			entry: ProvidedConfigEntry,
			contribution: EditorConfigSchemaContribution | undefined
		): SchemaConfigValueResolution => {
			if (!contribution) {
				allPaths ??= getKnownPaths(contributions);
				return unknownPath(entry, allPaths);
			}

			const { root, schema } = contribution;
			const entrySchema = getSchemaForConfigPath(root, schema, entry.path);
			if (entrySchema) {
				const message = contribution.validateValue?.(entry, entrySchema);
				return message ? { message } : resolveSchemaConfigValue(entry, entrySchema, decodeBinary);
			}
			if (schema.type === 'object' && !schema.properties && schema.additionalProperties !== false) {
				return { value: entry.value };
			}
			return unknownPath(entry, collectSchemaConfigPaths(root, schema));
		};

		for (const entry of entries) {
			const contribution = contributions.find(({ root }) => isUnderConfigRoot(entry.path, root));
			const resolved = resolveEntry(entry, contribution);
			if ('message' in resolved) {
				errors.push({ lineNumber: entry.sourceLineIndex, message: resolved.message, codeBlockId: entry.codeBlockId });
				continue;
			}
			const key = contribution?.scope === 'group' ? entry.groupPath : undefined;
			const scope = scopes.get(key) ?? createScope();
			setEditorConfigPath(scope.config, entry.path, resolved.value);
			scope.sources.set(entry.path, {
				providerId: entry.providerId,
				writable: entry.writable,
				codeBlockId: entry.codeBlockId,
				sourceLineIndex: entry.sourceLineIndex,
				value: resolved.value,
			});
			scopes.set(key, scope);
		}
		const groups = [...scopes].filter((entry): entry is [ProjectGroupPath, ConfigScope] => entry[0] !== undefined);
		for (const value of binaryCache.keys()) {
			if (!activeBinaryValues.has(value)) binaryCache.delete(value);
		}

		return {
			config: global.config,
			sources: {
				global: effectiveSources(global.config, global.sources),
				byGroupPath: Object.fromEntries(
					groups.map(([path, scope]) => [path, effectiveSources(scope.config, scope.sources)])
				),
			},
			errors,
		};
	};
}
