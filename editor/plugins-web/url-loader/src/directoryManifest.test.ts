import { afterEach, expect, test, vi } from 'vitest';
import { fetchDirectoryManifest, resolveDirectoryFileUrl } from './directoryManifest';

const DIRECTORY = 'https://assets.example/samples/';

afterEach(() => vi.unstubAllGlobals());

test('reads URI-list lines and normalizes file URLs into single directive arguments', async () => {
	const body =
		'# Sample files\r\n\r\n https://ASSETS.EXAMPLE:443/samples/drums/../kick take[1].pcm?take=2#velocity[3] \n' +
		'  # Another comment\rhttp://cdn.example/snare.pcm\rhttps://other.example/remote/tom.pcm\n';
	const fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/uri-list' } }));
	vi.stubGlobal('fetch', fetch);
	const signal = new AbortController().signal;

	const entries = await fetchDirectoryManifest(DIRECTORY, signal);

	expect(fetch).toHaveBeenCalledWith(`${DIRECTORY}index.uri`, { signal });
	expect(entries).toEqual([
		`${DIRECTORY}kick%20take%5B1%5D.pcm?take=2#velocity%5B3%5D`,
		'http://cdn.example/snare.pcm',
		'https://other.example/remote/tom.pcm',
	]);
});

test.each(['kick.pcm', 'ftp://assets.example/kick.pcm', 'https://assets.example/drums/', 'https://'])(
	'rejects a URI-list entry that is not an absolute HTTP(S) file URL: %s',
	async entry => {
		vi.stubGlobal('fetch', async () => new Response(`# Sample files\n${entry}\n`));
		await expect(fetchDirectoryManifest(DIRECTORY)).rejects.toThrow(/HTTP\(S\)|absolute|file|URI|URL/i);
	}
);

test('resolves contained relative selections and absolute files outside the directory', () => {
	expect(resolveDirectoryFileUrl(DIRECTORY, 'drums/kick take[1].pcm')).toBe(`${DIRECTORY}drums/kick%20take%5B1%5D.pcm`);
	expect(resolveDirectoryFileUrl(DIRECTORY, './kick:alternate.pcm')).toBe(`${DIRECTORY}kick:alternate.pcm`);
	expect(resolveDirectoryFileUrl(DIRECTORY, 'https://other.example/snare.pcm?take=2#hit')).toBe(
		'https://other.example/snare.pcm?take=2#hit'
	);
});

test.each([
	'../kick.pcm',
	'%2e%2e/kick.pcm',
	'/samples/kick.pcm',
	'//other.example/kick.pcm',
	'drums/',
	'file:///kick.pcm',
	'https://',
])('rejects unsafe or non-file selections: %s', path => {
	expect(resolveDirectoryFileUrl(DIRECTORY, path)).toBeUndefined();
});

test.each([404, 410])('treats a missing index (%s) as an empty directory', async status => {
	vi.stubGlobal('fetch', async () => new Response(null, { status }));
	await expect(fetchDirectoryManifest(DIRECTORY)).resolves.toEqual([]);
});

test('reports other HTTP failures when loading the index', async () => {
	vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }));
	await expect(fetchDirectoryManifest(DIRECTORY)).rejects.toThrow('403');
});

test('does not fetch an index when the request is already aborted', async () => {
	const controller = new AbortController();
	controller.abort();
	const fetch = vi.fn();
	vi.stubGlobal('fetch', fetch);

	await expect(fetchDirectoryManifest(DIRECTORY, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
	expect(fetch).not.toHaveBeenCalled();
});

test('discards an index when the request is aborted while reading its body', async () => {
	const controller = new AbortController();
	const response = new Response();
	vi.spyOn(response, 'text').mockImplementation(async () => {
		controller.abort();
		return `${DIRECTORY}kick.pcm`;
	});
	vi.stubGlobal('fetch', async () => response);

	await expect(fetchDirectoryManifest(DIRECTORY, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
