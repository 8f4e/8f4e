import { afterEach, expect, test, vi } from 'vitest';
import { fetchDirectoryManifest, resolveDirectoryFileUrl } from './directoryManifest';

const DIRECTORY = 'https://assets.example/samples/';

afterEach(() => vi.unstubAllGlobals());

test('loads the index and preserves file paths as single relative directive arguments', async () => {
	const files = [{ path: 'drums/kick take.pcm', label: 'Kick' }, { path: './kick:alternate.pcm' }];
	const fetch = vi.fn(async () => Response.json({ files }));
	vi.stubGlobal('fetch', fetch);
	const signal = new AbortController().signal;

	const entries = await fetchDirectoryManifest(DIRECTORY, signal);

	expect(fetch).toHaveBeenCalledWith(`${DIRECTORY}index.json`, { signal });
	expect(entries).toEqual([{ path: 'drums/kick%20take.pcm', label: 'Kick' }, { path: './kick:alternate.pcm' }]);
	expect(entries.map(entry => resolveDirectoryFileUrl(DIRECTORY, entry.path))).toEqual([
		`${DIRECTORY}drums/kick%20take.pcm`,
		`${DIRECTORY}kick:alternate.pcm`,
	]);
});

test.each(['../kick.pcm', '%2e%2e/kick.pcm', '/samples/kick.pcm', '//other.example/kick.pcm', 'drums/'])(
	'rejects %s as a manifest or selected file path',
	async path => {
		vi.stubGlobal('fetch', async () => Response.json({ files: [{ path }] }));
		expect(resolveDirectoryFileUrl(DIRECTORY, path)).toBeUndefined();
		await expect(fetchDirectoryManifest(DIRECTORY)).rejects.toThrow('relative file path');
	}
);

test.each([404, 410])('treats a missing index (%s) as an empty directory', async status => {
	vi.stubGlobal('fetch', async () => new Response(null, { status }));
	await expect(fetchDirectoryManifest(DIRECTORY)).resolves.toEqual([]);
});

test('reports other HTTP failures when loading the index', async () => {
	vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }));
	await expect(fetchDirectoryManifest(DIRECTORY)).rejects.toThrow('403');
});
