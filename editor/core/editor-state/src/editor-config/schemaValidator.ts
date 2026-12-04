import type {
	EditorConfig,
	EditorConfigEntry,
	EditorConfigLeafValue,
	EditorConfigObject,
	EditorConfigSchemaContribution,
	EditorConfigSource,
	JSONSchemaLike,
	State,
} from '@8f4e/editor-state-types';
import { type ProjectGroupPath, ROOT_PROJECT_GROUP_PATH } from '@8f4e/language-spec';
import { isMemoryId } from '../directives/runtimeDirectiveArgumentTypes';
import resolveMemoryIdentifier from '../memory/resolveMemoryIdentifier';
import isPlainObject from '../utils/isPlainObject';
import { setPathValue } from './setConfigPath';
import { formatDidYouMeanSuffix } from './suggestions';

function deepMergeConfigRoot(
	defaults: Record<string, unknown>,
	overrides: EditorConfigObject | undefined
): Record<string, unknown> {
	const merged: Record<string, unknown> = { ...defaults };

	if (!overrides) {
		return merged;
	}

	for (const [key, value] of Object.entries(overrides)) {
		if (value === undefined) {
			continue;
		}

		const defaultValue = merged[key];
		if (isPlainObject(defaultValue) && isPlainObject(value)) {
			merged[key] = deepMergeConfigRoot(defaultValue, value);
			continue;
		}

		merged[key] = value;
	}

	return merged;
}

function getEditorConfigRoot(config: EditorConfig | undefined, root: string): EditorConfigObject | undefined {
	const value = config?.[root];

	return isPlainObject(value) ? (value as EditorConfigObject) : undefined;
}

/** Build a requested group-local schema view from effective leaves, without retaining a second config tree. */
function getGroupConfigRoot(sources: Record<string, EditorConfigSource> | undefined, root: string): EditorConfigObject {
	const overrides: EditorConfigObject = {};
	const prefix = `${root}.`;
	for (const [path, { value }] of Object.entries(sources ?? {})) {
		if (path.startsWith(prefix)) setPathValue(overrides, path.slice(prefix.length), value);
	}
	return overrides;
}

function getSchemaOptions(schema: JSONSchemaLike): JSONSchemaLike[] {
	return [schema, ...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
}

function qualifyMemoryIdentifier(value: string, moduleId: string | undefined): string | undefined {
	if (value.includes(':')) {
		return value;
	}

	return moduleId ? `${moduleId}:${value}` : undefined;
}

function resolveMemoryAddressConfigValue(
	state: State,
	groupPath: ProjectGroupPath,
	value: unknown
): number | undefined {
	if (typeof value === 'number') {
		return Number.isInteger(value) && value >= 0 ? value : undefined;
	}

	const trimmedValue = typeof value === 'string' ? value.trim() : '';
	if (!trimmedValue) {
		return undefined;
	}

	const numericAddress = Number(trimmedValue);
	if (Number.isInteger(numericAddress) && numericAddress >= 0) {
		return numericAddress;
	}

	return resolveMemoryIdentifier(state, { kind: 'project', groupPath }, trimmedValue)?.memory.allocationUnitAddress;
}

function resolveFormattedConfigValues(
	value: unknown,
	schema: JSONSchemaLike,
	state: State | undefined,
	groupPath: ProjectGroupPath
): unknown {
	if (state && schema.format === 'memory-address') {
		return resolveMemoryAddressConfigValue(state, groupPath, value);
	}

	if (Array.isArray(value)) {
		return value.map(item =>
			schema.items ? resolveFormattedConfigValues(item, schema.items, state, groupPath) : item
		);
	}

	if (!isPlainObject(value)) {
		return value;
	}

	const resolved: Record<string, unknown> = { ...value };
	for (const option of getSchemaOptions(schema)) {
		for (const [key, childSchema] of Object.entries(option.properties ?? {})) {
			if (key in resolved) {
				resolved[key] = resolveFormattedConfigValues(resolved[key], childSchema, state, groupPath);
			}
		}

		if (option.additionalProperties && typeof option.additionalProperties === 'object') {
			for (const [key, childValue] of Object.entries(resolved)) {
				if (!(key in (option.properties ?? {}))) {
					resolved[key] = resolveFormattedConfigValues(childValue, option.additionalProperties, state, groupPath);
				}
			}
		}
	}

	return resolved;
}

/** Merge defaults and resolve formatted values. Group-scoped contributions read their overrides from state. */
export function resolveSchemaConfigRoot(
	contribution: EditorConfigSchemaContribution,
	editorConfig: EditorConfig | undefined,
	state?: State,
	groupPath: ProjectGroupPath = ROOT_PROJECT_GROUP_PATH
): Record<string, unknown> {
	const overrides =
		contribution.scope === 'group'
			? getGroupConfigRoot(state?.editorConfigSources.byGroupPath[groupPath], contribution.root)
			: getEditorConfigRoot(editorConfig, contribution.root);
	const config = deepMergeConfigRoot(contribution.defaults ?? {}, overrides);
	return resolveFormattedConfigValues(config, contribution.schema, state, groupPath) as Record<string, unknown>;
}

export function collectSchemaConfigPaths(root: string, schema: JSONSchemaLike): string[] {
	const paths: string[] = [];

	function visit(currentPath: string, currentSchema: JSONSchemaLike): void {
		const options = getSchemaOptions(currentSchema);
		for (const option of options) {
			if (option.type === 'object' || option.properties) {
				for (const [key, childSchema] of Object.entries(option.properties ?? {})) {
					visit(`${currentPath}.${key}`, childSchema);
				}

				if (option.additionalProperties && typeof option.additionalProperties === 'object') {
					visit(`${currentPath}.*`, option.additionalProperties);
				}
				continue;
			}

			if (option.type === 'array' && option.items) {
				visit(`${currentPath}.*`, option.items);
				continue;
			}

			paths.push(currentPath);
		}
	}

	visit(root, schema);

	return Array.from(new Set(paths));
}

export function getSchemaForConfigPath(root: string, schema: JSONSchemaLike, path: string): JSONSchemaLike | undefined {
	if (path === root) {
		return schema;
	}

	if (!path.startsWith(`${root}.`)) {
		return undefined;
	}

	const segments = path.slice(root.length + 1).split('.');
	let currentSchemas: JSONSchemaLike[] = [schema];

	for (const segment of segments) {
		const nextSchemas: JSONSchemaLike[] = [];

		for (const currentSchema of currentSchemas.flatMap(getSchemaOptions)) {
			const childSchema = currentSchema.properties?.[segment];
			if (childSchema) {
				nextSchemas.push(childSchema);
			}

			if (currentSchema.type === 'array' && currentSchema.items && /^\d+$/.test(segment)) {
				nextSchemas.push(currentSchema.items);
			}

			if (
				currentSchema.additionalProperties &&
				typeof currentSchema.additionalProperties === 'object' &&
				!childSchema
			) {
				nextSchemas.push(currentSchema.additionalProperties);
			}
		}

		if (nextSchemas.length === 0) {
			return undefined;
		}

		currentSchemas = nextSchemas;
	}

	return currentSchemas[0];
}

function parseBoolean(value: string): boolean | undefined {
	if (value === 'true') {
		return true;
	}

	if (value === 'false') {
		return false;
	}

	return undefined;
}

export function decodeBinaryConfig(value: string): Uint8Array | undefined {
	try {
		const decoded = atob(value);
		const bytes = new Uint8Array(decoded.length);
		for (let index = 0; index < bytes.length; index++) bytes[index] = decoded.charCodeAt(index);
		return bytes;
	} catch {
		return undefined;
	}
}

export type SchemaConfigValueResolution = { value: EditorConfigLeafValue } | { message: string };

/** Validate and normalize a provider value in a single pass. */
export function resolveSchemaConfigValue(
	entry: EditorConfigEntry,
	schema: JSONSchemaLike,
	decodeBinary = decodeBinaryConfig
): SchemaConfigValueResolution {
	const { value } = entry;
	const invalid = (message: string): SchemaConfigValueResolution => ({
		message: `${entry.diagnosticLabel} ${entry.path}: ${message}`,
	});

	const options = [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
	if (!schema.type && options.length > 0) {
		for (const option of options) {
			const resolved = resolveSchemaConfigValue(
				entry,
				{ ...option, format: option.format ?? schema.format },
				decodeBinary
			);
			if ('value' in resolved) return resolved;
		}
		return invalid(typeof value === 'string' ? `invalid value '${value}'` : 'invalid binary value');
	}

	if (schema.type === 'binary') {
		const bytes = typeof value === 'string' ? decodeBinary(value) : value;
		return bytes === undefined ? invalid('invalid base64 value') : { value: bytes };
	}
	if (typeof value !== 'string') return invalid('invalid binary value');

	const parsedValue =
		schema.type === 'integer' || schema.type === 'number'
			? Number(value)
			: schema.type === 'boolean'
				? (parseBoolean(value) ?? value)
				: value;

	if (schema.enum && !schema.enum.includes(parsedValue)) {
		const suggestion =
			typeof parsedValue === 'string'
				? formatDidYouMeanSuffix(
						value,
						schema.enum.filter((value): value is string => typeof value === 'string')
					)
				: '';
		return invalid(`invalid value '${value}'${suggestion}`);
	}

	if (schema.type === 'integer' && !Number.isInteger(parsedValue)) {
		return invalid(`invalid integer value '${value}'`);
	}

	if (schema.type === 'number' && !Number.isFinite(parsedValue)) {
		return invalid(`invalid number value '${value}'`);
	}

	if (schema.type === 'boolean' && typeof parsedValue !== 'boolean') {
		return invalid(`invalid boolean value '${value}'`);
	}

	if (schema.type === 'string' && (schema.format === 'memory-address' || schema.format === 'module-memory-id')) {
		if (!isMemoryId(value)) return invalid(`invalid string value '${value}'`);
		const qualified = qualifyMemoryIdentifier(value, entry.moduleId);
		return qualified === undefined
			? invalid(`memory value '${value}' must include a module id outside module blocks`)
			: { value: qualified };
	}

	if (schema.type === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) {
		return invalid(`invalid string value '${value}'`);
	}

	if (typeof parsedValue === 'number' && schema.minimum !== undefined && parsedValue < schema.minimum) {
		return invalid(`value ${value} must be at least ${schema.minimum}`);
	}

	if (schema.type === 'object') {
		return invalid('expected nested config values');
	}

	if (!schema.type && schema.format === 'memory-address') {
		const numericAddress = Number(value);
		if (!Number.isInteger(numericAddress) || numericAddress < 0) {
			return { value: qualifyMemoryIdentifier(value, entry.moduleId) ?? value };
		}
	}

	return { value: parsedValue };
}
