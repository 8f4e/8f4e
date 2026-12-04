import type {
	EditorConfig,
	EditorConfigEntry,
	EditorConfigLeafValue,
	EditorConfigSchemaContribution,
	JSONSchemaLike,
	State,
} from '@8f4e/editor-state-types';
import { ROOT_PROJECT_GROUP_PATH } from '@8f4e/language-spec';
import { isMemoryId } from '../directives/runtimeDirectiveArgumentTypes';
import resolveMemoryIdentifier from '../memory/resolveMemoryIdentifier';
import isPlainObject from '../utils/isPlainObject';
import { readConfigPath } from './configPath';
import { formatDidYouMeanSuffix } from './suggestions';

function deepMergeConfigRoot(
	defaults: Record<string, unknown>,
	overrides: EditorConfig | undefined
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

function getEditorConfigRoot(config: EditorConfig | undefined, root: string): EditorConfig | undefined {
	const value = readConfigPath(config, root);

	return isPlainObject(value) ? (value as EditorConfig) : undefined;
}

function getPropertySchema(
	schema: Extract<JSONSchemaLike, { type: 'object' }>,
	key: string
): JSONSchemaLike | undefined {
	return (
		schema.properties?.[key] ??
		(typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined)
	);
}

function qualifyMemoryIdentifier(value: string, moduleId: string | undefined): string | undefined {
	if (value.includes(':')) {
		return value;
	}

	return moduleId ? `${moduleId}:${value}` : undefined;
}

function resolveMemoryAddressConfigValue(state: State, value: unknown): number | undefined {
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

	return resolveMemoryIdentifier(state, { kind: 'project', groupPath: ROOT_PROJECT_GROUP_PATH }, trimmedValue)?.memory
		.allocationUnitAddress;
}

function resolveFormattedConfigValues(value: unknown, schema: JSONSchemaLike, state: State | undefined): unknown {
	if (schema.type !== 'object' && state && schema.format === 'memory-address') {
		return resolveMemoryAddressConfigValue(state, value);
	}

	if (schema.type !== 'object' || !isPlainObject(value)) {
		return value;
	}

	const resolved: Record<string, unknown> = { ...value };
	for (const [key, childValue] of Object.entries(resolved)) {
		const childSchema = getPropertySchema(schema, key);
		if (childSchema) resolved[key] = resolveFormattedConfigValues(childValue, childSchema, state);
	}

	return resolved;
}

/** Merge defaults and resolve formatted values for a global config root. */
export function resolveSchemaConfigRoot(
	contribution: EditorConfigSchemaContribution,
	editorConfig: EditorConfig | undefined,
	state?: State
): Record<string, unknown> {
	const config = deepMergeConfigRoot(contribution.defaults ?? {}, getEditorConfigRoot(editorConfig, contribution.root));
	return resolveFormattedConfigValues(config, contribution.schema, state) as Record<string, unknown>;
}

export function collectSchemaConfigPaths(root: string, schema: JSONSchemaLike): string[] {
	if (schema.type !== 'object') return [root];
	const paths = Object.entries(schema.properties ?? {}).flatMap(([key, child]) =>
		collectSchemaConfigPaths(`${root}.${key}`, child)
	);
	if (typeof schema.additionalProperties === 'object')
		paths.push(...collectSchemaConfigPaths(`${root}.*`, schema.additionalProperties));
	return paths;
}

export function getSchemaForConfigPath(root: string, schema: JSONSchemaLike, path: string): JSONSchemaLike | undefined {
	if (path === root) {
		return schema;
	}

	if (!path.startsWith(`${root}.`)) {
		return undefined;
	}

	let current: JSONSchemaLike | undefined = schema;
	for (const segment of path.slice(root.length + 1).split('.')) {
		if (current?.type !== 'object') return undefined;
		current = getPropertySchema(current, segment);
	}

	return current;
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

	if (schema.type === undefined) {
		for (const option of schema.anyOf) {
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
	if (schema.type === 'object') return invalid('expected nested config values');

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

	return { value: parsedValue };
}
