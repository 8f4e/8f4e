import type { ProjectGroupPath } from '@8f4e/language-spec';
import type { EditorCodeBlock, ParsedDirectiveRecord } from '../code-blocks/types';

export interface JSONSchemaLike {
	type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null' | 'binary';
	format?: string;
	properties?: Record<string, JSONSchemaLike>;
	required?: readonly string[];
	items?: JSONSchemaLike;
	additionalProperties?: boolean | JSONSchemaLike;
	enum?: readonly unknown[];
	oneOf?: readonly JSONSchemaLike[];
	anyOf?: readonly JSONSchemaLike[];
	minimum?: number;
	pattern?: string;
}

export type EditorConfigPrimitiveValue = string | number | boolean;
/** Native binary values are immutable by contract. Providers publish a new array when bytes change. */
export type EditorConfigLeafValue = EditorConfigPrimitiveValue | Uint8Array;
export type EditorConfigValue = EditorConfigLeafValue | EditorConfigObject | EditorConfigValue[];

export interface EditorConfigObject {
	[key: string]: EditorConfigValue | undefined;
}

export interface EditorConfig extends EditorConfigObject {
	export?: EditorConfigObject & {
		fileName?: string;
	};
}

/** Resolved overrides, present only for project levels with group-scoped configuration. */
export type EditorConfigByGroupPath = Partial<Record<ProjectGroupPath, EditorConfig>>;

/** The provider and source location supplying an effective, resolved config value. */
export interface EditorConfigSource {
	providerId: string;
	writable: boolean;
	codeBlockId: number;
	sourceLineIndex: number;
	value: EditorConfigLeafValue;
}

export interface EditorConfigSources {
	global: Record<string, EditorConfigSource>;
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

/** A value supplied by a provider for one of the source block's directives. */
export type EditorConfigProviderEntry = Pick<EditorConfigEntry, 'path' | 'value' | 'sourceLineIndex'>;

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
	/** Collect from the supplied block inputs; call the registration's refresh when any other dependency changes. */
	collect(source: EditorConfigProviderSource): {
		entries: readonly EditorConfigProviderEntry[];
		errors?: readonly EditorConfigProviderDiagnostic[];
	};
	/** Optionally write back a resolved value to this provider's owning source. */
	write?(block: EditorCodeBlock, source: EditorConfigSource, value: EditorConfigLeafValue): boolean;
}

export interface EditorConfigProviderRegistration {
	/** Resolve again when data outside the supplied block inputs changes. */
	refresh(): void;
	dispose(): void;
}

export type RegisterEditorConfigProvider = (
	id: string,
	provider: EditorConfigProvider
) => EditorConfigProviderRegistration;

export type SetEditorConfigValue = (groupPath: ProjectGroupPath, path: string, value: EditorConfigLeafValue) => boolean;
