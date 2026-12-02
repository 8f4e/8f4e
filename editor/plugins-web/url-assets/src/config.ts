import type { EditorConfig, EditorConfigByGroupPath, EditorConfigSchemaContribution } from '@8f4e/editor-state-types';
import type { ProjectGroupPath } from '@8f4e/language-spec';

const MODULE_MEMORY_ID_SCHEMA = {
	type: 'string' as const,
	format: 'module-memory-id',
};

const URL_ASSET_SCHEMA = {
	type: 'object' as const,
	properties: {
		url: { type: 'string' as const, pattern: '^\\S+$' },
		path: { type: 'string' as const, pattern: '^\\S+$' },
		memory: MODULE_MEMORY_ID_SCHEMA,
		memories: {
			type: 'object' as const,
			additionalProperties: MODULE_MEMORY_ID_SCHEMA,
		},
	},
	additionalProperties: false,
};

export const urlAssetsEditorConfigSchemaContribution: EditorConfigSchemaContribution = {
	root: 'urlAssets',
	scope: 'group',
	schema: {
		type: 'object',
		properties: {
			baseUrl: { type: 'string', pattern: '^\\S+$' },
		},
		additionalProperties: URL_ASSET_SCHEMA,
	},
};

export interface UrlAssetLoadRequest {
	groupPath: ProjectGroupPath;
	id: string;
	url: string;
	memoryIds: string[];
}

function resolveScopeRequests(groupPath: ProjectGroupPath, config: EditorConfig['urlAssets']): UrlAssetLoadRequest[] {
	const { baseUrl, ...assets } = (config ?? {}) as { baseUrl?: string };
	const entries = assets as Record<
		string,
		{ url?: string; path?: string; memory?: string; memories?: Record<string, string> }
	>;
	return Object.entries(entries).flatMap(([id, asset]) => {
		const url =
			asset.url ??
			(asset.path && (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/${asset.path.replace(/^\/+/, '')}` : asset.path));
		if (!url) return [];
		const targets = [...(asset.memory ? [asset.memory] : []), ...Object.values(asset.memories ?? {})];
		return targets.length ? [{ groupPath, id, url, memoryIds: [...new Set(targets)] }] : [];
	});
}

/** Resolves each scope's assets, including its own optional base URL, independently. */
export function resolveUrlAssetLoadRequests(configByGroupPath: EditorConfigByGroupPath): UrlAssetLoadRequest[] {
	return Object.entries(configByGroupPath).flatMap(([groupPath, config]) =>
		resolveScopeRequests(groupPath, config?.urlAssets)
	);
}
