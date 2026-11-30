export interface JSONSchemaLike {
	type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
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
export type EditorConfigValue = EditorConfigPrimitiveValue | EditorConfigObject | EditorConfigValue[];

export interface EditorConfigObject {
	[key: string]: EditorConfigValue | undefined;
}

export interface EditorConfig extends EditorConfigObject {
	export?: EditorConfigObject & {
		fileName?: string;
	};
}

export interface EditorConfigSchemaContribution {
	root: string;
	defaults?: Record<string, unknown>;
	schema: JSONSchemaLike;
	/** Return a diagnostic for a feature-specific constraint before ordinary schema validation. */
	validateValue?: (entry: EditorConfigEntry, schema: JSONSchemaLike) => string | undefined;
}

export interface EditorConfigSchemaContributionRegistry {
	/** IDs beginning with `builtin:` are reserved for editor-owned fallbacks. */
	[contributionId: string]: EditorConfigSchemaContribution | undefined;
}

export interface EditorConfigEntry {
	path: string;
	value: string;
	sourceLineIndex: number;
	codeBlockId: number;
	moduleId?: string;
}
