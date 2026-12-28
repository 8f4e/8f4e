import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLocalFolders } from './localFolders';

const signal = new AbortController().signal;
const missing = new DOMException('Missing', 'NotFoundError');

function installStorage() {
	const folders = new Map<string, unknown>();
	vi.stubGlobal('indexedDB', {
		open() {
			const database = {
				close() {},
				transaction() {
					const transaction = {
						oncomplete: () => {},
						objectStore: () => ({
							get: (key: string[]) => ({ result: folders.get(JSON.stringify(key)) }),
							put: (folder: unknown, key: string[]) => folders.set(JSON.stringify(key), folder),
						}),
					};
					queueMicrotask(() => transaction.oncomplete());
					return transaction;
				},
			};
			const request = { result: database, onsuccess: () => {} };
			queueMicrotask(() => request.onsuccess());
			return request;
		},
	});
}

function installPicker() {
	const child = {
		getFileHandle: vi.fn(async () => ({ getFile: async () => new Blob([new Uint8Array([0, 255, 7])]) })),
	};
	const root = {
		queryPermission: vi.fn(async (): Promise<PermissionState> => 'granted'),
		requestPermission: vi.fn(async (): Promise<PermissionState> => 'granted'),
		getDirectoryHandle: vi.fn(async () => child),
		entries: vi.fn(async function* () {
			yield ['index.uri', { kind: 'file' }];
			yield ['kit %', { kind: 'directory' }];
			yield ['README', { kind: 'file' }];
		}),
	};
	const pick = vi.fn(async () => root);
	vi.stubGlobal('showDirectoryPicker', pick);
	return { root, child, pick };
}

beforeEach(installStorage);
afterEach(() => vi.unstubAllGlobals());

it('restores a project and alias only, listing all file types and decoding names once', async () => {
	const { root, child, pick } = installPicker();
	const current = createLocalFolders('project-a');
	expect(await current.status('drums', signal)).toBe('connect');
	await current.connect('drums');
	expect(pick).toHaveBeenCalledWith({ mode: 'read' });
	current.dispose();

	const restored = createLocalFolders('project-a');
	expect(await restored.list('drums/', signal)).toEqual({
		status: 'done',
		files: ['drums/kit%20%25/', 'drums/README', 'drums/index.uri'],
	});
	expect(await restored.read('drums/kit%20%25/Kick%2520.pcm', signal)).toEqual(new Uint8Array([0, 255, 7]));
	expect(root.getDirectoryHandle).toHaveBeenCalledWith('kit %');
	expect(child.getFileHandle).toHaveBeenCalledWith('Kick%20.pcm');
	expect(await restored.status('other', signal)).toBe('connect');
	expect(await createLocalFolders('project-b').status('drums', signal)).toBe('connect');
	expect(pick).toHaveBeenCalledTimes(1);
});

it('checks restored permissions without reading or prompting until the user reconnects', async () => {
	const { root, pick } = installPicker();
	await createLocalFolders('project').connect('drums');
	root.queryPermission.mockResolvedValue('prompt');
	const restored = createLocalFolders('project');
	expect(await restored.list('drums/', signal)).toEqual({ status: 'reconnect' });
	expect(await restored.read('drums/kick', signal)).toBeUndefined();
	expect(root.entries).not.toHaveBeenCalled();
	expect(root.requestPermission).not.toHaveBeenCalled();
	root.requestPermission.mockResolvedValueOnce('denied');
	await expect(restored.connect('drums')).rejects.toThrow('Read access denied');
	const reconnecting = restored.connect('drums');
	expect(root.requestPermission).toHaveBeenCalledWith({ mode: 'read' });
	await reconnecting;
	expect(pick).toHaveBeenCalledTimes(1);
});

it('waits for renewed permission if access is revoked during a read', async () => {
	const { root, child } = installPicker();
	const folders = createLocalFolders('project');
	await folders.connect('drums');
	const denied = new DOMException('Denied', 'NotAllowedError');
	child.getFileHandle.mockRejectedValue(denied);
	await expect(folders.read('drums/kit/kick', signal)).rejects.toBe(denied);
	root.queryPermission.mockResolvedValueOnce('granted').mockResolvedValue('prompt');
	expect(await folders.read('drums/kit/kick', signal)).toBeUndefined();
	expect(await folders.status('drums', signal)).toBe('reconnect');
	expect(root.requestPermission).not.toHaveBeenCalled();
});

it('keeps a valid root for a missing file and offers a replacement for a stale root', async () => {
	const { root, child, pick } = installPicker();
	const folders = createLocalFolders('project');
	await folders.connect('drums');
	child.getFileHandle.mockRejectedValue(missing);
	await expect(folders.read('drums/kit/kick', signal)).rejects.toThrow('Local file not found');
	expect(await folders.status('drums', signal)).toBe('connected');
	root.entries.mockImplementation(async function* () {
		yield await Promise.reject(missing);
	});
	expect(await folders.read('drums/kit/kick', signal)).toBeUndefined();
	expect(await folders.status('drums', signal)).toBe('connect');
	await folders.connect('drums');
	expect(pick).toHaveBeenCalledTimes(2);
});

it('discards a folder selected after project disposal', async () => {
	installPicker();
	const folders = createLocalFolders('project');
	const pending = folders.connect('drums');
	folders.dispose();
	await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
	expect(await createLocalFolders('project').status('drums', signal)).toBe('connect');
});

it('allows a new selection after a saved handle disappears during reconnection', async () => {
	const { root, pick } = installPicker();
	const folders = createLocalFolders('project');
	await folders.connect('drums');
	root.queryPermission.mockResolvedValue('prompt');
	expect(await folders.status('drums', signal)).toBe('reconnect');
	root.requestPermission.mockRejectedValueOnce(missing);
	await expect(folders.connect('drums')).rejects.toBe(missing);
	expect(await folders.status('drums', signal)).toBe('connect');
	await folders.connect('drums');
	expect(pick).toHaveBeenCalledTimes(2);
});

it('discards a file read superseded while a handle is pending', async () => {
	const { child } = installPicker();
	const folders = createLocalFolders('project');
	await folders.connect('drums');
	const controller = new AbortController();
	const getFile = vi.fn(async () => new Blob());
	child.getFileHandle.mockImplementationOnce(async () => {
		controller.abort();
		return { getFile };
	});
	await expect(folders.read('drums/kit/kick', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
	expect(getFile).not.toHaveBeenCalled();
});

it('reports missing browser support before attempting a read', async () => {
	vi.stubGlobal('showDirectoryPicker', undefined);
	await expect(createLocalFolders('project').read('drums/kick', signal)).rejects.toThrow('directory picker support');
});
