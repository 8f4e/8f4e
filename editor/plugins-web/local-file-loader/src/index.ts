import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { getDirectiveGroupPath, logError, matchRuntimeDirectives, walkProjectBlocks } from '@8f4e/editor-state';
import type {
	EditorCodeBlock,
	EditorConfigProviderDiagnostic,
	EditorConfigProviderEntry,
	EditorLifecycleEvents,
} from '@8f4e/editor-state-types';
import { installLoadPicker, type LoadPickerCatalog, type LocalLoadPickerEntry } from './loadPicker';
import { createLocalFolders } from './localFolders';
import { type LocalRequest, requestKey, resolveLocalSource } from './resolveLocalPath';

type Read =
	| { status: 'pending'; controller: AbortController; indicator: LoadingIndicatorHandle }
	| { status: 'waiting' }
	| { status: 'done'; bytes: Uint8Array }
	| { status: 'failed'; message: string };

type Catalog = LoadPickerCatalog & { request: LocalRequest; controller?: AbortController };

/** Provide raw bytes and local folder controls for the current editor project. */
export const localFileLoaderPlugin: EditorPlugin = {
	id: 'local-file-loader',
	setup: context => {
		const { store, events, loading } = context;
		const state = store.getState();
		// projectWillReplace still sees the outgoing ID. Bind the next folder set on first use.
		let folders: ReturnType<typeof createLocalFolders> | undefined;
		const getFolders = () => (folders ??= createLocalFolders(state.project.id));
		const reads = new Map<string, Read>();
		const catalogs = new Map<string, Catalog>();
		const connecting = new Set<string>();
		const registration = store.registerConfigProvider('local-file-loader', {
			diagnosticLabel: '@loadLocal',
			collect: ({ directives }) => {
				const entries: EditorConfigProviderEntry[] = [];
				const errors: EditorConfigProviderDiagnostic[] = [];
				for (const { args, sourceLineIndex } of matchRuntimeDirectives(directives, [{ name: 'loadLocal' }])) {
					const source = resolveLocalSource(args);
					if ('error' in source) {
						errors.push({ sourceLineIndex, message: source.error });
						continue;
					}
					const read = source.selectedPath ? reads.get(source.selectedPath) : undefined;
					if (read?.status === 'done') entries.push({ path: args[0], value: read.bytes, sourceLineIndex });
					else entries.push({ path: args[0], pending: true, sourceLineIndex });
					if (read?.status === 'failed') errors.push({ sourceLineIndex, message: read.message });
				}
				return { entries, errors };
			},
		});

		function readLoads(block: EditorCodeBlock): LocalLoadPickerEntry[] {
			const entries: LocalLoadPickerEntry[] = [];
			for (const directive of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'loadLocal' }])) {
				const source = resolveLocalSource(directive.args);
				if ('error' in source) continue;
				entries.push({ directive, ...source });
			}
			return entries;
		}

		function removeRead(path: string, read: Read) {
			if (read.status === 'pending') {
				read.controller.abort();
				read.indicator.cancel();
			}
			reads.delete(path);
		}

		async function readFile(path: string, alias: string, message: string) {
			const controller = new AbortController();
			const indicator = loading.add({ id: `local:${path}`, message });
			reads.set(path, { status: 'pending', controller, indicator });
			try {
				const bytes = await getFolders().read(path, controller.signal);
				if (controller.signal.aborted) return;
				if (bytes === undefined) {
					reads.set(path, { status: 'waiting' });
					indicator.cancel();
					syncCatalogs(alias);
					return;
				}
				reads.set(path, { status: 'done', bytes });
				indicator.done();
			} catch (error) {
				if (controller.signal.aborted) return;
				reads.set(path, { status: 'failed', message: `@loadLocal: ${String(error)}` });
				indicator.fail();
				// A folder can disappear between checking permission and reading a file.
				syncCatalogs(alias);
			}
			registration.refresh();
		}

		function syncReads() {
			const requested = new Map<string, { alias: string; message: string }>();
			for (const block of walkProjectBlocks(state.project.rootLevel)) {
				const group = getDirectiveGroupPath(block);
				for (const { selectedPath, directive, request } of readLoads(block)) {
					if (selectedPath && !requested.has(selectedPath)) {
						requested.set(selectedPath, {
							alias: request.alias,
							message: `Loading ${group ? `${group}/` : ''}${directive.args[0]}...`,
						});
					}
				}
			}
			for (const [path, read] of reads) {
				if (!requested.has(path)) removeRead(path, read);
			}
			for (const [path, { alias, message }] of requested) {
				if (!reads.has(path)) void readFile(path, alias, message);
			}
		}

		async function loadCatalog(request: LocalRequest) {
			const key = requestKey(request);
			const controller = new AbortController();
			catalogs.set(key, { request, status: 'pending', controller });
			try {
				const catalog =
					request.kind === 'permission'
						? { status: await getFolders().status(request.alias, controller.signal) }
						: await getFolders().list(request.path, controller.signal);
				if (controller.signal.aborted) return;
				catalogs.set(key, { request, ...catalog });
			} catch (error) {
				if (controller.signal.aborted) return;
				catalogs.set(key, { request, status: 'failed', message: String(error) });
			}
			picker.refresh();
		}

		function syncCatalogs(refreshAlias?: string) {
			const requested = new Map(picker.getRequests().map(request => [requestKey(request), request]));
			for (const [key, catalog] of catalogs) {
				if (requested.has(key) && catalog.request.alias !== refreshAlias) continue;
				catalog.controller?.abort();
				catalogs.delete(key);
			}
			for (const [key, request] of requested) {
				if (!catalogs.has(key)) void loadCatalog(request);
			}
			picker.refresh();
		}

		async function connectDirectory(alias: string) {
			if (connecting.has(alias)) return;
			connecting.add(alias);
			const current = getFolders();
			try {
				await current.connect(alias);
			} catch (error) {
				if (current !== folders) return;
				if (error instanceof DOMException && error.name === 'AbortError') return;
				logError(state, `@loadLocal: ${String(error)}`);
			} finally {
				if (current === folders) connecting.delete(alias);
			}
			if (current !== folders) return;
			for (const [key, read] of reads) {
				if (key.startsWith(`${alias}/`)) removeRead(key, read);
			}
			syncReads();
			syncCatalogs(alias);
			registration.refresh();
		}

		const picker = installLoadPicker(context, {
			readLoads,
			readCatalog: request => catalogs.get(requestKey(request)),
			retryCatalog: request => {
				void loadCatalog(request);
				picker.refresh();
			},
			connectDirectory,
			onDirectoryChange: syncCatalogs,
			selectFile: (codeBlock, { directive }, path) => {
				if (path === directive.args[1]) return;
				store.projectTransactions.setDirectiveArguments(
					[{ codeBlock, directive, argumentIndex: 1, value: path, replaceReference: true }],
					{
						history: 'checkpoint',
					}
				);
			},
		});

		function syncDirectives({ sourceChanged }: EditorLifecycleEvents['projectDirectivesChanged']) {
			if (!sourceChanged) return;
			syncReads();
			syncCatalogs();
		}

		function clearProject() {
			folders?.dispose();
			folders = undefined;
			connecting.clear();
			for (const catalog of catalogs.values()) catalog.controller?.abort();
			catalogs.clear();
			for (const [path, read] of reads) removeRead(path, read);
		}

		const onLevelNavigated = () => syncCatalogs();
		events.on('projectWillReplace', clearProject);
		events.on('projectDirectivesChanged', syncDirectives);
		events.on('projectLevelNavigated', onLevelNavigated);
		syncReads();
		syncCatalogs();
		return () => {
			events.off('projectWillReplace', clearProject);
			events.off('projectDirectivesChanged', syncDirectives);
			events.off('projectLevelNavigated', onLevelNavigated);
			picker.dispose();
			clearProject();
			registration.dispose();
		};
	},
};
