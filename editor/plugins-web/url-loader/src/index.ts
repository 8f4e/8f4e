import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { isLongDirectiveArgumentReference, matchRuntimeDirectives, walkProjectBlocks } from '@8f4e/editor-state';
import type { EditorConfigProviderDiagnostic, EditorConfigProviderEntry } from '@8f4e/editor-state-types';
import fetchUrlData from './fetchUrlData';

type Download =
	| { status: 'pending'; controller: AbortController; indicator: LoadingIndicatorHandle }
	| { status: 'done'; bytes: Uint8Array }
	| { status: 'failed'; message: string };

/** Provides read-only binary config values downloaded from URLs declared with @load. */
export const urlLoaderPlugin: EditorPlugin = {
	id: 'url-loader',
	setup: ({ store, loading }) => {
		const state = store.getState();
		const downloads = new Map<string, Download>();
		const registration = store.registerConfigProvider('url-loader', {
			diagnosticLabel: '@load',
			collect: ({ directives }) => {
				const entries: EditorConfigProviderEntry[] = [];
				const errors: EditorConfigProviderDiagnostic[] = [];
				for (const { args, sourceLineIndex } of matchRuntimeDirectives(directives, [{ name: 'load' }])) {
					if (args.length !== 2) {
						errors.push({ sourceLineIndex, message: '@load requires exactly 2 arguments: <path> <url>' });
						continue;
					}
					const [path, url] = args;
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
				const data = await fetchUrlData(url, controller.signal);
				if (controller.signal.aborted) return;
				downloads.set(url, { status: 'done', bytes: new Uint8Array(data) });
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
				const groupPath = block.childLevel?.path ?? block.projectPath;
				for (const { args } of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'load' }])) {
					if (args.length !== 2 || args.some(isLongDirectiveArgumentReference)) continue;
					const [path, url] = args;
					if (!requested.has(url)) requested.set(url, `Loading ${groupPath ? `${groupPath}/` : ''}${path}...`);
				}
			}
			for (const [url, pending] of downloads) {
				if (!requested.has(url)) removeDownload(url, pending);
			}
			for (const [url, message] of requested) {
				if (!downloads.has(url)) void download(url, message);
			}
		}

		store.subscribe('projectChange', syncRequests);
		syncRequests();
		return () => {
			store.unsubscribe('projectChange', syncRequests);
			for (const [url, pending] of downloads) removeDownload(url, pending);
			registration.dispose();
		};
	},
};
