import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { getDirectiveGroupPath, logError, matchRuntimeDirectives, walkProjectBlocks } from '@8f4e/editor-state';
import type {
	EditorCodeBlock,
	EditorConfigProviderDiagnostic,
	EditorConfigProviderEntry,
	EditorLifecycleEvents,
} from '@8f4e/editor-state-types';
import { type DirectoryLoadPickerEntry, installLoadPicker, type LoadPickerCatalog } from './loadPicker';
import { createLocalFolders } from './localFolders';
import { resolveLocalSource } from './resolveLocalPath';

type Read =
	| { status: 'pending'; controller: AbortController; indicator: LoadingIndicatorHandle }
	| { status: 'done'; bytes: Uint8Array }
	| { status: 'failed'; message: string };

type Catalog = LoadPickerCatalog & { controller?: AbortController };

function aliasOf(path: string) {
	return path.split('/', 1)[0];
}

/** Provide raw bytes and local folder controls for the host's current project identity. */
export function createLocalFileLoaderPlugin({ getProjectId }: { getProjectId: () => string }): EditorPlugin {
	return {
		id: 'local-file-loader',
		setup: context => {
			const { store, events, loading } = context;
			const state = store.getState();
			let folders = createLocalFolders(getProjectId());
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
						if (!source.selectedPath) continue;
						const read = reads.get(source.selectedPath);
						if (read?.status === 'done') entries.push({ path: args[0], value: read.bytes, sourceLineIndex });
						if (read?.status === 'failed') errors.push({ sourceLineIndex, message: read.message });
					}
					return { entries, errors };
				},
			});

			function readDirectoryLoads(block: EditorCodeBlock): DirectoryLoadPickerEntry[] {
				const entries: DirectoryLoadPickerEntry[] = [];
				for (const directive of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'loadLocal' }])) {
					const source = resolveLocalSource(directive.args);
					if ('error' in source) continue;
					// Direct loads need only the alias permission, without enumerating the directory.
					const directoryPath = source.browse ? source.directoryPath : aliasOf(source.directoryPath);
					entries.push({ directive, ...source, directoryPath });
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

			async function readFile(path: string, message: string) {
				const controller = new AbortController();
				const indicator = loading.add({ id: `local:${path}`, message });
				reads.set(path, { status: 'pending', controller, indicator });
				try {
					const bytes = await folders.read(path, controller.signal);
					if (controller.signal.aborted) return;
					reads.set(path, { status: 'done', bytes });
					indicator.done();
				} catch (error) {
					if (controller.signal.aborted) return;
					reads.set(path, { status: 'failed', message: `@loadLocal: ${String(error)}` });
					indicator.fail();
					// A folder can disappear between checking permission and reading a file.
					const alias = aliasOf(path);
					if (catalogs.get(alias)?.status === 'done') void loadCatalog(alias);
				}
				registration.refresh();
			}

			function syncReads() {
				const requested = new Map<string, string>();
				for (const block of walkProjectBlocks(state.project.rootLevel)) {
					const group = getDirectiveGroupPath(block);
					for (const { selectedPath, directive } of readDirectoryLoads(block)) {
						if (selectedPath && !requested.has(selectedPath)) {
							requested.set(selectedPath, `Loading ${group ? `${group}/` : ''}${directive.args[0]}...`);
						}
					}
				}
				for (const [path, read] of reads) {
					if (!requested.has(path)) removeRead(path, read);
				}
				for (const [path, message] of requested) {
					if (!reads.has(path)) void readFile(path, message);
				}
			}

			async function loadCatalog(path: string) {
				const controller = new AbortController();
				catalogs.set(path, { status: 'pending', controller });
				try {
					let catalog: LoadPickerCatalog;
					if (path.endsWith('/')) {
						catalog = await folders.list(path, controller.signal);
					} else {
						const status = await folders.status(path, controller.signal);
						catalog = status === 'connected' ? { status: 'done', files: [] } : { status };
					}
					if (controller.signal.aborted) return;
					catalogs.set(path, catalog);
				} catch (error) {
					if (controller.signal.aborted) return;
					catalogs.set(path, { status: 'failed', message: String(error) });
				}
				picker.refresh();
			}

			function syncCatalogs() {
				const requested = new Set(picker.getRequestedPaths());
				for (const [path, catalog] of catalogs) {
					if (requested.has(path)) continue;
					catalog.controller?.abort();
					catalogs.delete(path);
				}
				for (const path of requested) {
					if (!catalogs.has(path)) void loadCatalog(path);
				}
				picker.refresh();
			}

			async function connectDirectory(path: string) {
				const alias = aliasOf(path);
				if (connecting.has(alias)) return;
				connecting.add(alias);
				const current = folders;
				try {
					await current.connect(path);
				} catch (error) {
					if (current !== folders) return;
					if (error instanceof DOMException && error.name === 'AbortError') return;
					logError(state, `@loadLocal: ${String(error)}`);
				} finally {
					if (current === folders) connecting.delete(alias);
				}
				if (current !== folders) return;
				for (const [key, catalog] of catalogs) {
					if (aliasOf(key) !== alias) continue;
					catalog.controller?.abort();
					catalogs.delete(key);
				}
				for (const [key, read] of reads) {
					if (aliasOf(key) === alias) removeRead(key, read);
				}
				syncReads();
				syncCatalogs();
				registration.refresh();
			}

			const picker = installLoadPicker(context, {
				readDirectoryLoads,
				readCatalog: path => catalogs.get(path),
				retryCatalog: path => {
					void loadCatalog(path);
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
				folders.dispose();
				connecting.clear();
				for (const catalog of catalogs.values()) catalog.controller?.abort();
				catalogs.clear();
				for (const [path, read] of reads) removeRead(path, read);
			}

			function replaceProject() {
				clearProject();
				folders = createLocalFolders(getProjectId());
			}

			events.on('projectWillReplace', replaceProject);
			events.on('projectDirectivesChanged', syncDirectives);
			events.on('projectLevelNavigated', syncCatalogs);
			syncReads();
			syncCatalogs();
			return () => {
				events.off('projectWillReplace', replaceProject);
				events.off('projectDirectivesChanged', syncDirectives);
				events.off('projectLevelNavigated', syncCatalogs);
				picker.dispose();
				clearProject();
				registration.dispose();
			};
		},
	};
}
