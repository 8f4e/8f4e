import type {
	CodeError,
	EditorConfig,
	EditorConfigSchemaContribution,
	EditorConfigSchemaContributionRegistry,
	EditorConfigSource,
	EditorConfigSources,
} from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';
import { setEditorConfigPath } from './configPath';
import type { ProvidedConfigEntry } from './configProviders';
import { isUnderConfigRoot } from './registerConfigSchemas';
import {
	collectSchemaConfigPaths,
	decodeBinaryConfig,
	getSchemaForConfigPath,
	resolveSchemaConfigValue,
	type SchemaConfigValueResolution,
} from './schemaValidator';
import { formatDidYouMeanSuffix } from './suggestions';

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
		const global = new Map<string, EditorConfigSource>();
		// Undefined selects global config; the empty group path still has its own scope.
		const scopes = new Map<ProjectGroupPath | undefined, Map<string, EditorConfigSource>>([[undefined, global]]);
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
		): SchemaConfigValueResolution | { pending: true } => {
			if (!contribution) {
				allPaths ??= getKnownPaths(contributions);
				return unknownPath(entry, allPaths);
			}

			const { root, schema } = contribution;
			const entrySchema = getSchemaForConfigPath(root, schema, entry.path);
			if (entrySchema) {
				if (entry.pending) {
					const binary =
						entrySchema.type === 'binary' ||
						(entrySchema.type === undefined && entrySchema.anyOf.some(option => option.type === 'binary'));
					return binary
						? { pending: true }
						: { message: `${entry.diagnosticLabel} ${entry.path}: invalid binary value` };
				}
				const message = contribution.validateValue?.(entry, entrySchema);
				return message ? { message } : resolveSchemaConfigValue(entry, entrySchema, decodeBinary);
			}
			return unknownPath(entry, collectSchemaConfigPaths(root, schema));
		};

		for (const entry of entries) {
			const contribution = contributions.find(({ root }) => isUnderConfigRoot(entry.path, root));
			const resolved = resolveEntry(entry, contribution);
			if ('message' in resolved) {
				errors.push({
					lineNumber: entry.sourceLineIndex,
					message: resolved.message,
					codeBlockId: entry.codeBlockId,
					projectPath: entry.projectPath,
				});
				continue;
			}
			const key = contribution?.scope === 'group' ? entry.groupPath : undefined;
			const scope = scopes.get(key) ?? new Map<string, EditorConfigSource>();
			scope.set(entry.path, {
				providerId: entry.providerId,
				codeBlockId: entry.codeBlockId,
				sourceLineIndex: entry.sourceLineIndex,
				...('pending' in resolved
					? { pending: true, writable: false }
					: { writable: entry.writable, value: resolved.value }),
			});
			scopes.set(key, scope);
		}
		const config: EditorConfig = {};
		for (const [path, source] of global) {
			if (!source.pending) setEditorConfigPath(config, path, source.value);
		}
		const groups = [...scopes].filter(([path]) => path !== undefined);
		for (const value of binaryCache.keys()) {
			if (!activeBinaryValues.has(value)) binaryCache.delete(value);
		}

		return {
			config,
			sources: {
				global: Object.fromEntries(global),
				byGroupPath: Object.fromEntries(groups.map(([path, scope]) => [path, Object.fromEntries(scope)])),
			},
			errors,
		};
	};
}
