import type {
	EditorConfig,
	EditorConfigEntry,
	EditorConfigLeafValue,
	EditorConfigObject,
	EditorConfigSchemaContribution,
	JSONSchemaLike,
	State,
} from '@8f4e/editor-state-types';
import { type ProjectGroupPath, ROOT_PROJECT_GROUP_PATH } from '@8f4e/language-spec';
import { isMemoryId } from '../directives/runtimeDirectiveArgumentTypes';
import resolveMemoryIdentifier from '../memory/resolveMemoryIdentifier';
import isPlainObject from '../utils/isPlainObject';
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

/** Merge defaults and resolve formatted values, evaluating memory references in the supplied owning group. */
export function resolveSchemaConfigRoot(
	contribution: EditorConfigSchemaContribution,
	editorConfig: EditorConfig | undefined,
	state?: State,
	groupPath: ProjectGroupPath = ROOT_PROJECT_GROUP_PATH
): Record<string, unknown> {
	const config = deepMergeConfigRoot(contribution.defaults ?? {}, getEditorConfigRoot(editorConfig, contribution.root));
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

export function parseSchemaConfigValue(
	value: EditorConfigEntry['value'],
	schema: JSONSchemaLike,
	entry?: EditorConfigEntry,
	decodeBinary = decodeBinaryConfig
): EditorConfigLeafValue {
	if (typeof value !== 'string') return value;
	if (schema.type === 'binary') return decodeBinary(value) ?? value;
	if (!schema.type && schema.format === 'memory-address') {
		const numericAddress = Number(value);
		if (!Number.isInteger(numericAddress) || numericAddress < 0) {
			return qualifyMemoryIdentifier(value, entry?.moduleId) ?? value;
		}
	}

	const options = [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
	if (!schema.type && options.length > 0) {
		const matchingOption = options.find(
			option =>
				validateSchemaConfigValue(
					{
						diagnosticLabel: entry?.diagnosticLabel ?? 'config',
						path: '',
						value,
						groupPath: entry?.groupPath ?? ROOT_PROJECT_GROUP_PATH,
						sourceLineIndex: 0,
						codeBlockId: -1,
						moduleId: entry?.moduleId,
					},
					{ ...option, format: option.format ?? schema.format },
					decodeBinary
				) === undefined
		);
		return matchingOption
			? parseSchemaConfigValue(
					value,
					{ ...matchingOption, format: matchingOption.format ?? schema.format },
					entry,
					decodeBinary
				)
			: value;
	}

	if (schema.type === 'integer' || schema.type === 'number') {
		return Number(value);
	}

	if (schema.type === 'boolean') {
		return parseBoolean(value) ?? value;
	}

	if ((schema.format === 'memory-address' || schema.format === 'module-memory-id') && schema.type === 'string') {
		return qualifyMemoryIdentifier(value, entry?.moduleId) ?? value;
	}

	return value;
}

function validateModuleMemoryIdentifier(entry: EditorConfigEntry, value: string): string | undefined {
	if (!isMemoryId(value)) {
		return `${entry.diagnosticLabel} ${entry.path}: invalid string value '${value}'`;
	}

	if (!value.includes(':') && !entry.moduleId) {
		return `${entry.diagnosticLabel} ${entry.path}: memory value '${value}' must include a module id outside module blocks`;
	}

	return undefined;
}

export function validateSchemaConfigValue(
	entry: EditorConfigEntry,
	schema: JSONSchemaLike,
	decodeBinary = decodeBinaryConfig
): string | undefined {
	const options = [...(schema.oneOf ?? []), ...(schema.anyOf ?? [])];
	if (!schema.type && options.length > 0) {
		if (
			options.some(
				option =>
					validateSchemaConfigValue(entry, { ...option, format: option.format ?? schema.format }, decodeBinary) ===
					undefined
			)
		) {
			return undefined;
		}
		return typeof entry.value === 'string'
			? `${entry.diagnosticLabel} ${entry.path}: invalid value '${entry.value}'`
			: `${entry.diagnosticLabel} ${entry.path}: invalid binary value`;
	}

	if (schema.type === 'binary') {
		return entry.value instanceof Uint8Array || decodeBinary(entry.value) !== undefined
			? undefined
			: `${entry.diagnosticLabel} ${entry.path}: invalid base64 value`;
	}
	if (typeof entry.value !== 'string') return `${entry.diagnosticLabel} ${entry.path}: invalid binary value`;

	const parsedValue = parseSchemaConfigValue(entry.value, schema);

	if (schema.enum && !schema.enum.includes(parsedValue)) {
		const suggestion =
			typeof parsedValue === 'string'
				? formatDidYouMeanSuffix(
						entry.value,
						schema.enum.filter((value): value is string => typeof value === 'string')
					)
				: '';
		return `${entry.diagnosticLabel} ${entry.path}: invalid value '${entry.value}'${suggestion}`;
	}

	if (schema.type === 'integer') {
		if (!Number.isInteger(parsedValue)) {
			return `${entry.diagnosticLabel} ${entry.path}: invalid integer value '${entry.value}'`;
		}
	}

	if (schema.type === 'number') {
		if (typeof parsedValue !== 'number' || !Number.isFinite(parsedValue)) {
			return `${entry.diagnosticLabel} ${entry.path}: invalid number value '${entry.value}'`;
		}
	}

	if (schema.type === 'boolean' && typeof parsedValue !== 'boolean') {
		return `${entry.diagnosticLabel} ${entry.path}: invalid boolean value '${entry.value}'`;
	}

	if (schema.type === 'string' && typeof parsedValue !== 'string') {
		return `${entry.diagnosticLabel} ${entry.path}: invalid string value '${entry.value}'`;
	}

	if (schema.type === 'string' && (schema.format === 'memory-address' || schema.format === 'module-memory-id')) {
		return validateModuleMemoryIdentifier(entry, entry.value);
	}

	if (schema.type === 'string' && schema.pattern && !new RegExp(schema.pattern).test(String(parsedValue))) {
		return `${entry.diagnosticLabel} ${entry.path}: invalid string value '${entry.value}'`;
	}

	if (typeof parsedValue === 'number' && schema.minimum !== undefined && parsedValue < schema.minimum) {
		return `${entry.diagnosticLabel} ${entry.path}: value ${entry.value} must be at least ${schema.minimum}`;
	}

	if (schema.type === 'object' && !isPlainObject(parsedValue)) {
		return `${entry.diagnosticLabel} ${entry.path}: expected nested config values`;
	}

	return undefined;
}
