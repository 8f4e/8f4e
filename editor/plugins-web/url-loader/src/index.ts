import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import {
	getDirectiveGroupPath,
	isLongDirectiveArgumentReference,
	matchRuntimeDirectives,
	resolveConfigValue,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import type {
	EditorConfigProviderDiagnostic,
	EditorConfigProviderEntry,
	EditorLifecycleEvents,
} from '@8f4e/editor-state-types';
import fetchUrlData from './fetchUrlData';
import resolveLoadUrl from './resolveLoadUrl';

type Download =
	| { status: 'pending'; controller: AbortController; indicator: LoadingIndicatorHandle }
	| { status: 'done'; bytes: Uint8Array }
	| { status: 'failed'; message: string };

/** Provides read-only binary config values downloaded from URLs declared with @load. */
export const urlLoaderPlugin: EditorPlugin = {
	id: 'url-loader',
	setup: ({ store, events, loading }) => {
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
			for (const groupPath of Object.keys(state.editorConfigByGroupPath)) {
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
					if (args.length !== 2) {
						errors.push({ sourceLineIndex, message: '@load requires exactly 2 arguments: <path> <url>' });
						continue;
					}
					const [path, rawUrl] = args;
					const url = resolveLoadUrl(rawUrl, baseUrls.get(groupPath));
					if (url === undefined) {
						errors.push({ sourceLineIndex, message: `@load: cannot resolve URL '${rawUrl}'` });
						continue;
					}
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
					if (args.length !== 2 || args.some(isLongDirectiveArgumentReference)) continue;
					const [path, rawUrl] = args;
					const url = resolveLoadUrl(rawUrl, baseUrls.get(groupPath));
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

		function updateBaseUrls() {
			const next = readBaseUrls();
			if (next.size === baseUrls.size && [...next].every(([groupPath, url]) => baseUrls.get(groupPath) === url))
				return false;
			baseUrls = next;
			return true;
		}

		function syncDirectives({ sourceChanged, configChanged }: EditorLifecycleEvents['projectDirectivesChanged']) {
			const baseChanged = configChanged && updateBaseUrls();
			if (sourceChanged || baseChanged) syncRequests();
			if (baseChanged) registration.refresh();
		}

		events.on('projectDirectivesChanged', syncDirectives);
		syncRequests();
		return () => {
			events.off('projectDirectivesChanged', syncDirectives);
			for (const [url, pending] of downloads) removeDownload(url, pending);
			registration.dispose();
			unregisterSchema();
		};
	},
};
