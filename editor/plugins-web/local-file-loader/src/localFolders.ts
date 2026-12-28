import { decodePath } from './resolveLocalPath';

type Folder = FileSystemDirectoryHandle & {
	queryPermission(options: { mode: 'read' }): Promise<PermissionState>;
	requestPermission(options: { mode: 'read' }): Promise<PermissionState>;
};

type Browser = typeof globalThis & {
	showDirectoryPicker?: (options: { mode: 'read' }) => Promise<Folder>;
};

type Connection = { status: 'connect' } | { status: 'reconnect' } | { status: 'connected'; root: Folder };

const STORE = 'folders';

/** Keep handles in origin-local storage, keyed by project and alias. */
async function accessStorage(
	projectId: string,
	alias: string,
	signal: AbortSignal,
	folder?: Folder
): Promise<Folder | undefined> {
	const database = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('8f4e-local-files', 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	try {
		signal.throwIfAborted();
		const transaction = database.transaction(STORE, folder ? 'readwrite' : 'readonly');
		const store = transaction.objectStore(STORE);
		const key = [projectId, alias];
		const request = folder ? store.put(folder, key) : store.get(key);
		return await new Promise((resolve, reject) => {
			transaction.oncomplete = () => resolve(folder ?? request.result);
			transaction.onabort = () => reject(transaction.error);
		});
	} finally {
		database.close();
	}
}

function directoryPicker() {
	const browser = globalThis as Browser;
	if (!browser.showDirectoryPicker) throw new Error('Local folders require a browser with directory picker support');
	if (!browser.indexedDB) throw new Error('Local folders require IndexedDB storage');
	return browser.showDirectoryPicker.bind(browser);
}

function isMissing(error: unknown) {
	return error instanceof DOMException && error.name === 'NotFoundError';
}

/** Resolve only validated references within the explicitly linked folder for this project. */
export function createLocalFolders(projectId: string) {
	const lifetime = new AbortController();
	const handles = new Map<string, Promise<Folder | undefined>>();
	const reconnect = new Map<string, Folder>();

	function forget(alias: string, handle: Promise<Folder | undefined>) {
		if (handles.get(alias) !== handle) return;
		handles.set(alias, Promise.resolve(undefined));
		reconnect.delete(alias);
	}

	async function connection(alias: string, signal: AbortSignal): Promise<Connection> {
		signal.throwIfAborted();
		directoryPicker();
		let handle = handles.get(alias);
		if (!handle) {
			handle = accessStorage(projectId, alias, lifetime.signal).catch(error => {
				handles.delete(alias);
				throw error;
			});
			handles.set(alias, handle);
		}
		const root = await handle;
		signal.throwIfAborted();
		if (!root) return { status: 'connect' };
		try {
			const permission = await root.queryPermission({ mode: 'read' });
			signal.throwIfAborted();
			if (handles.get(alias) !== handle) return connection(alias, signal);
			if (permission === 'granted') {
				reconnect.delete(alias);
				return { status: 'connected', root };
			}
			reconnect.set(alias, root);
			return { status: 'reconnect' };
		} catch (error) {
			signal.throwIfAborted();
			if (!isMissing(error)) throw error;
			forget(alias, handle);
			return { status: 'connect' };
		}
	}

	async function directory(root: Folder, names: string[], signal: AbortSignal) {
		let current: FileSystemDirectoryHandle = root;
		for (const name of names) {
			current = await current.getDirectoryHandle(name);
			signal.throwIfAborted();
		}
		return current;
	}

	async function rootMissing(alias: string, root: Folder, error: unknown, signal: AbortSignal) {
		if (!isMissing(error)) return false;
		// A missing child alone should not unlink an otherwise usable root.
		signal.throwIfAborted();
		const handle = handles.get(alias);
		if (!handle || (await handle) !== root) return false;
		const entries = root.entries();
		try {
			await entries.next();
			return false;
		} catch (cause) {
			if (!isMissing(cause)) throw cause;
			signal.throwIfAborted();
			forget(alias, handle);
			return true;
		} finally {
			await entries.return?.();
		}
	}

	return {
		async status(alias: string, signal: AbortSignal) {
			return (await connection(alias, AbortSignal.any([signal, lifetime.signal]))).status;
		},

		/** Call directly from the user gesture that opens the picker or renews access. */
		async connect(alias: string) {
			lifetime.signal.throwIfAborted();
			const root = reconnect.get(alias);
			if (root) {
				const handle = handles.get(alias)!;
				try {
					const permission = await root.requestPermission({ mode: 'read' });
					lifetime.signal.throwIfAborted();
					if (permission !== 'granted') throw new Error(`Read access denied for ${alias}`);
					reconnect.delete(alias);
					return;
				} catch (error) {
					if (isMissing(error)) forget(alias, handle);
					throw error;
				}
			}
			const folder = await directoryPicker()({ mode: 'read' });
			lifetime.signal.throwIfAborted();
			await accessStorage(projectId, alias, lifetime.signal, folder);
			lifetime.signal.throwIfAborted();
			handles.set(alias, Promise.resolve(folder));
			reconnect.delete(alias);
		},

		async list(path: string, signal: AbortSignal) {
			const active = AbortSignal.any([signal, lifetime.signal]);
			const [alias, ...names] = decodePath(path);
			const result = await connection(alias, active);
			if (result.status !== 'connected') return result;
			try {
				const folder = await directory(result.root, names, active);
				const directories: string[] = [];
				const files: string[] = [];
				for await (const [name, entry] of folder.entries()) {
					active.throwIfAborted();
					const reference = path + encodeURIComponent(name);
					if (entry.kind === 'directory') directories.push(`${reference}/`);
					else files.push(reference);
				}
				active.throwIfAborted();
				return { status: 'done' as const, files: [...directories.sort(), ...files.sort()] };
			} catch (error) {
				if (await rootMissing(alias, result.root, error, active)) return { status: 'connect' as const };
				throw error;
			}
		},

		/** A missing folder connection waits for a user gesture. File errors still reject. */
		async read(path: string, signal: AbortSignal) {
			const active = AbortSignal.any([signal, lifetime.signal]);
			const [alias, ...names] = decodePath(path);
			const fileName = names.pop()!;
			const result = await connection(alias, active);
			if (result.status !== 'connected') return undefined;
			try {
				const folder = await directory(result.root, names, active);
				const handle = await folder.getFileHandle(fileName);
				active.throwIfAborted();
				const file = await handle.getFile();
				active.throwIfAborted();
				const bytes = await file.arrayBuffer();
				active.throwIfAborted();
				return new Uint8Array(bytes);
			} catch (error) {
				if (await rootMissing(alias, result.root, error, active)) return undefined;
				if (error instanceof DOMException && error.name === 'NotAllowedError') {
					// Permission may have changed between the initial check and the file operation.
					if ((await connection(alias, active)).status !== 'connected') return undefined;
				}
				if (isMissing(error)) throw new Error(`Local file not found: ${path}`);
				throw error;
			}
		},

		dispose() {
			lifetime.abort();
			handles.clear();
			reconnect.clear();
		},
	};
}
