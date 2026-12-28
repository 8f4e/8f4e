import type { ProjectGroupPath } from '@8f4e/language-spec';
import type { EditorCodeBlock, ParsedDirectiveRecord } from '../code-blocks/types';

interface EditorConfigObjectSchema {
	type: 'object';
	properties?: Record<string, JSONSchemaLike>;
	additionalProperties?: boolean | JSONSchemaLike;
}

interface EditorConfigScalarSchema {
	type: 'string' | 'number' | 'integer' | 'boolean' | 'binary';
	format?: string;
	enum?: readonly unknown[];
	minimum?: number;
	pattern?: string;
}

interface EditorConfigUnionSchema {
	type?: undefined;
	format?: string;
	anyOf: readonly EditorConfigScalarSchema[];
}

/** A config path is either an object namespace or a leaf; alternatives describe only leaf values. */
export type JSONSchemaLike = EditorConfigObjectSchema | EditorConfigScalarSchema | EditorConfigUnionSchema;

/** Native binary values are immutable by contract. Providers publish a new array when bytes change. */
export type EditorConfigLeafValue = string | number | boolean | Uint8Array;
export type EditorConfigValue = EditorConfigLeafValue | EditorConfig;

export interface EditorConfig {
	[key: string]: EditorConfigValue | undefined;
}

/** The effective provider and source location, including binary references awaiting their bytes. */
export type EditorConfigSource = {
	providerId: string;
	codeBlockId: number;
	sourceLineIndex: number;
} & (
	| { writable: boolean; value: EditorConfigLeafValue; pending?: never }
	| { writable: false; pending: true; value?: never }
);

export interface EditorConfigSources {
	global: Record<string, EditorConfigSource>;
	/** Effective group-local values and their providers, present only for groups with authored overrides. */
	byGroupPath: Partial<Record<ProjectGroupPath, Record<string, EditorConfigSource>>>;
}

export interface EditorConfigSchemaContribution {
	readonly root: string;
	/** Group-scoped roots resolve independently in each project level, including the root. */
	readonly scope?: 'group';
	defaults?: Record<string, unknown>;
	schema: JSONSchemaLike;
	/** Return a diagnostic for a feature-specific constraint before ordinary schema validation. */
	validateValue?: (entry: EditorConfigEntry, schema: JSONSchemaLike) => string | undefined;
}

export interface EditorConfigSchemaContributionRegistry {
	readonly [contributionId: string]: EditorConfigSchemaContribution | undefined;
}

/** Claim schema IDs and namespaces atomically. Returns the owner's unregister function. */
export type RegisterEditorConfigSchemas = (contributions: EditorConfigSchemaContributionRegistry) => () => void;

export interface EditorConfigEntry {
	/** The provider's user-facing label for validation diagnostics. */
	diagnosticLabel: string;
	path: string;
	/** Authored text to be parsed by the schema, or native bytes to be used as-is. */
	value: string | Uint8Array;
	/** Canonical owning group path (empty for the root project). */
	groupPath: ProjectGroupPath;
	sourceLineIndex: number;
	codeBlockId: number;
	moduleId?: string;
}

/** A pending binary declaration participates in normal source precedence without supplying placeholder bytes. */
export type EditorConfigProviderEntry = Pick<EditorConfigEntry, 'path' | 'sourceLineIndex'> &
	({ value: EditorConfigEntry['value']; pending?: never } | { pending: true; value?: never });

/** A provider diagnostic within the source block being collected. */
export interface EditorConfigProviderDiagnostic {
	sourceLineIndex: number;
	message: string;
}

export interface EditorConfigProviderSource {
	block: Pick<EditorCodeBlock, 'creationIndex' | 'projectPath' | 'name' | 'blockType' | 'readOnly'>;
	groupPath: ProjectGroupPath;
	/** Parsed directives in source order, excluding unresolved long arguments. */
	directives: readonly ParsedDirectiveRecord[];
}

/** A synchronous source of config values, independent of the schemas that validate them. */
export interface EditorConfigProvider {
	readonly diagnosticLabel: string;
	collect(source: EditorConfigProviderSource): {
		entries: readonly EditorConfigProviderEntry[];
		errors?: readonly EditorConfigProviderDiagnostic[];
	};
	/** Optionally write back a resolved value to this provider's owning source. */
	write?(block: EditorCodeBlock, source: EditorConfigSource, value: EditorConfigLeafValue): boolean;
}

export interface EditorConfigProviderRegistration {
	/** Resolve again when provider-owned data changes independently of project source. */
	refresh(): void;
	dispose(): void;
}

export type RegisterEditorConfigProvider = (
	id: string,
	provider: EditorConfigProvider
) => EditorConfigProviderRegistration;

export type SetEditorConfigValue = (groupPath: ProjectGroupPath, path: string, value: EditorConfigLeafValue) => boolean;
