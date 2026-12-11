import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import {
	getDirectiveGroupPath,
	matchRuntimeDirectives,
	resolveConfigValue,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import type {
	EditorCodeBlock,
	EditorConfigProviderDiagnostic,
	EditorConfigProviderEntry,
	EditorLifecycleEvents,
} from '@8f4e/editor-state-types';
import { fetchDirectoryManifest, resolveDirectoryFileUrl } from './directoryManifest';
import fetchUrlData from './fetchUrlData';
import { type DirectoryLoadPickerEntry, installLoadPicker, type LoadPickerCatalog } from './loadPicker';
import resolveLoadUrl from './resolveLoadUrl';

type Download =
	| { status: 'pending'; controller: AbortController; indicator: LoadingIndicatorHandle }
	| { status: 'done'; bytes: Uint8Array }
	| { status: 'failed'; message: string };

type Catalog = LoadPickerCatalog & { controller?: AbortController };

type LoadSource = {
	url?: string;
	directoryUrl?: string;
	selectedPath?: string;
	error?: string;
};

function resolveLoadSource(args: readonly string[], baseUrl?: string): LoadSource {
	if (args.length < 2 || args.length > 3) {
		return { error: '@load requires <path> <url> [selected-file]' };
	}
	const [, rawUrl, selectedPath] = args;
	const url = resolveLoadUrl(rawUrl, baseUrl);
	if (url === undefined) return { error: `@load: cannot resolve URL '${rawUrl}'` };

	const protocol = new URL(url).protocol;
	const hasDirectorySlash = rawUrl.split(/[?#]/, 1)[0].endsWith('/');
	if ((protocol === 'https:' || protocol === 'http:') && hasDirectorySlash) {
		if (selectedPath === undefined) return { directoryUrl: url };
		const selectedUrl = resolveDirectoryFileUrl(url, selectedPath);
		return selectedUrl === undefined
			? { directoryUrl: url, selectedPath, error: '@load: selected file must be a relative path inside the directory' }
			: { directoryUrl: url, selectedPath, url: selectedUrl };
	}

	return selectedPath === undefined
		? { url }
		: { error: '@load: a selected file requires a directory URL ending in /' };
}

/** Provides read-only binary config values and directory pickers for @load. */
export const urlLoaderPlugin: EditorPlugin = {
	id: 'url-loader',
	setup: context => {
		const { store, events, loading } = context;
		const state = store.getState();
		const unregisterSchema = store.registerConfigSchemas({
			load: {
				root: 'load',
				scope: 'group',
				schema: {
					type: 'object',
					properties: { baseUrl: { type: 'string' } },
					additionalProperties: false,
				},
			},
		});
		function readBaseUrls() {
			const urls = new Map<string, string>();
			for (const groupPath of Object.keys(state.editorConfigSources.byGroupPath)) {
				const value = resolveConfigValue(state, groupPath, 'load.baseUrl');
				if (typeof value === 'string') urls.set(groupPath, value);
			}
			return urls;
		}
		let baseUrls = readBaseUrls();
		const downloads = new Map<string, Download>();
		const registration = store.registerConfigProvider('url-loader', {
			diagnosticLabel: '@load',
			collect: ({ groupPath, directives }) => {
				const entries: EditorConfigProviderEntry[] = [];
				const errors: EditorConfigProviderDiagnostic[] = [];
				for (const { args, sourceLineIndex } of matchRuntimeDirectives(directives, [{ name: 'load' }])) {
					const { url, error } = resolveLoadSource(args, baseUrls.get(groupPath));
					if (error !== undefined) errors.push({ sourceLineIndex, message: error });
					if (url === undefined) continue;
					const [path] = args;
					const download = downloads.get(url);
					if (download?.status === 'done') entries.push({ path, value: download.bytes, sourceLineIndex });
					else if (download?.status === 'failed') errors.push({ sourceLineIndex, message: download.message });
				}
				return { entries, errors };
			},
		});

		async function download(url: string, message: string) {
			const controller = new AbortController();
			const indicator = loading.add({ id: `load:${url}`, message });
			downloads.set(url, { status: 'pending', controller, indicator });
			try {
				const bytes = await fetchUrlData(url, controller.signal);
				if (controller.signal.aborted) return;
				downloads.set(url, { status: 'done', bytes });
				indicator.done();
			} catch (error) {
				if (controller.signal.aborted) return;
				downloads.set(url, { status: 'failed', message: `@load: ${String(error)}` });
				indicator.fail();
			}
			registration.refresh();
		}

		function removeDownload(url: string, download: Download) {
			if (download.status === 'pending') {
				download.controller.abort();
				download.indicator.cancel();
			}
			downloads.delete(url);
		}

		function syncRequests() {
			const requested = new Map<string, string>();
			for (const block of walkProjectBlocks(state.project.rootLevel)) {
				const groupPath = getDirectiveGroupPath(block);
				for (const { args } of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'load' }])) {
					const { url } = resolveLoadSource(args, baseUrls.get(groupPath));
					const [path] = args;
					if (url !== undefined && !requested.has(url))
						requested.set(url, `Loading ${groupPath ? `${groupPath}/` : ''}${path}...`);
				}
			}
			for (const [url, pending] of downloads) {
				if (!requested.has(url)) removeDownload(url, pending);
			}
			for (const [url, message] of requested) {
				if (!downloads.has(url)) void download(url, message);
			}
		}

		const catalogs = new Map<string, Catalog>();

		function readDirectoryLoads(block: EditorCodeBlock): DirectoryLoadPickerEntry[] {
			const entries: DirectoryLoadPickerEntry[] = [];
			const baseUrl = baseUrls.get(getDirectiveGroupPath(block));
			for (const directive of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'load' }])) {
				const { directoryUrl, selectedPath } = resolveLoadSource(directive.args, baseUrl);
				if (directoryUrl !== undefined) entries.push({ directive, directoryUrl, selectedPath });
			}
			return entries;
		}

		async function loadCatalog(directoryUrl: string) {
			const controller = new AbortController();
			catalogs.set(directoryUrl, { status: 'pending', controller });
			try {
				const files = await fetchDirectoryManifest(directoryUrl, controller.signal);
				if (controller.signal.aborted) return;
				catalogs.set(directoryUrl, { status: 'done', files });
			} catch {
				if (controller.signal.aborted) return;
				catalogs.set(directoryUrl, { status: 'failed' });
			}
			picker.refresh();
		}

		const picker = installLoadPicker(context, {
			readDirectoryLoads,
			readCatalog: directoryUrl => catalogs.get(directoryUrl),
			retryCatalog: directoryUrl => {
				if (catalogs.get(directoryUrl)?.status !== 'failed') return;
				void loadCatalog(directoryUrl);
				picker.refresh();
			},
			selectFile: (codeBlock, { directive }, value) => {
				store.projectTransactions.setDirectiveArguments([{ codeBlock, directive, argumentIndex: 2, value }], {
					history: 'checkpoint',
				});
			},
		});

		function syncCatalogs() {
			const requested = new Set<string>();
			for (const block of state.project.activeLevel.blocks) {
				for (const { directoryUrl } of readDirectoryLoads(block)) requested.add(directoryUrl);
			}
			for (const [url, catalog] of catalogs) {
				if (requested.has(url)) continue;
				catalog.controller?.abort();
				catalogs.delete(url);
			}
			for (const url of requested) {
				if (!catalogs.has(url)) void loadCatalog(url);
			}
			picker.refresh();
		}

		function updateBaseUrls() {
			const next = readBaseUrls();
			if (next.size === baseUrls.size && [...next].every(([groupPath, url]) => baseUrls.get(groupPath) === url))
				return false;
			baseUrls = next;
			return true;
		}

		function syncDirectives({ sourceChanged, configChanged }: EditorLifecycleEvents['projectDirectivesChanged']) {
			const baseChanged = configChanged && updateBaseUrls();
			if (sourceChanged || baseChanged) {
				syncRequests();
				syncCatalogs();
			}
			if (baseChanged) registration.refresh();
		}

		events.on('projectDirectivesChanged', syncDirectives);
		store.subscribe('project.activeLevel.blocks', syncCatalogs);
		syncRequests();
		syncCatalogs();
		return () => {
			events.off('projectDirectivesChanged', syncDirectives);
			store.unsubscribe('project.activeLevel.blocks', syncCatalogs);
			picker.dispose();
			for (const catalog of catalogs.values()) catalog.controller?.abort();
			catalogs.clear();
			for (const [url, pending] of downloads) removeDownload(url, pending);
			registration.dispose();
			unregisterSchema();
		};
	},
};
