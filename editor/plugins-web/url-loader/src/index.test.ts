import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import * as editorState from '@8f4e/editor-state';
import { resolveConfigSource, resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { urlLoaderPlugin } from './index';

const DIRECTORY = 'https://example.com/samples/';
const CATALOG = `${DIRECTORY}index.json`;
const URL = 'https://example.com/kick.pcm';
const OTHER = 'https://example.com/snare.pcm';

beforeEach(() => vi.stubGlobal('document', { baseURI: 'https://editor.example/editor/index.html' }));
afterEach(() => vi.unstubAllGlobals());

function setup(text: string, registerSchema = true) {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { state, store, events } = harness;
	const schema = () =>
		store.registerConfigSchemas({
			data: {
				root: 'data',
				scope: 'group',
				schema: { type: 'object', additionalProperties: { type: 'binary' } },
			},
		});
	if (registerSchema) schema();
	const uninstall = harness.install(urlLoaderPlugin);
	const load = (source: string) =>
		events.dispatch('loadProject', { project: parseProjectSource(`8f4e/v1\n${source}`) });
	load(text);
	const edit = (...directives: string[]) => {
		const block = state.project.rootLevel.blocks.find(block => block.name === 'assets')!;
		store.projectTransactions.apply({
			updates: [{ codeBlock: block, code: ['note assets', ...directives, 'noteEnd'] }],
		});
	};
	return { ...harness, uninstall, schema, load, edit };
}

function note(...directives: string[]) {
	return ['note assets', ...directives, 'noteEnd'].join('\n');
}

function deferredFetch() {
	const pending = new Map<string, { resolve: (response: Response) => void; signal: AbortSignal }>();
	const fetch = vi.fn(
		(url: string, { signal }: { signal: AbortSignal }) =>
			new Promise<Response>(resolve => pending.set(url, { resolve, signal }))
	);
	vi.stubGlobal('fetch', fetch);
	vi.stubGlobal('caches', undefined);
	return {
		fetch,
		pending,
		wait: (url: string) => vi.waitFor(() => expect(pending.has(url)).toBe(true)),
		finish: (url: string, bytes: Uint8Array<ArrayBuffer>) => pending.get(url)!.resolve(new Response(bytes)),
	};
}

it('provides read-only config with the original URL in serialized source and no compiler invalidation', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @load data.kick ${URL}`));
	const revision = test.state.compilerInputRevision;
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(test.state.loadingIndicators).toContainEqual(
		expect.objectContaining({ id: `load:${URL}`, message: 'Loading data.kick...', status: 'loading' })
	);
	await network.wait(URL);
	network.finish(URL, new Uint8Array([0, 1, 255]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(0, 1, 255)));
	expect(resolveConfigSource(test.state, '', 'data.kick')).toMatchObject({ providerId: 'url-loader', writable: false });
	expect(test.store.setConfigValue('', 'data.kick', Uint8Array.of(0, 0, 0))).toBe(false);
	expect(test.state.compilerInputRevision).toBe(revision);
	expect(test.state.loadingIndicators).toContainEqual(expect.objectContaining({ id: `load:${URL}`, status: 'done' }));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toEqual([
		'note assets',
		`; @load data.kick ${URL}`,
		'noteEnd',
	]);
});

it('shares the catalog for directory pickers and downloads a file only after it is selected', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @load data.kick ${DIRECTORY}`, `; @load data.snare ${DIRECTORY}`));
	await network.wait(CATALOG);
	expect(network.fetch).toHaveBeenCalledOnce();
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	network.pending.get(CATALOG)!.resolve(Response.json({ files: [{ path: 'drums/kick.pcm' }] }));

	test.edit(`; @load data.kick ${DIRECTORY} drums/kick.pcm`, `; @load data.snare ${DIRECTORY}`);
	const selectedUrl = `${DIRECTORY}drums/kick.pcm`;
	await network.wait(selectedUrl);
	network.finish(selectedUrl, Uint8Array.of(7, 9));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(7, 9)));
	expect(network.fetch).toHaveBeenCalledTimes(2);
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBeUndefined();
});

it('requires an explicit trailing slash to browse an HTTP origin', async () => {
	const network = deferredFetch();
	const origin = 'https://example.com';
	const test = setup(note(`; @load data.root ${origin}`, `; @load data.picker ${origin}/`));
	await network.wait(`${origin}/`);
	await network.wait(`${origin}/index.json`);
	network.finish(`${origin}/`, Uint8Array.of(42));
	network.pending.get(`${origin}/index.json`)!.resolve(Response.json({ files: [] }));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.root')).toEqual(Uint8Array.of(42)));
	expect(resolveConfigValue(test.state, '', 'data.picker')).toBeUndefined();
});

it('loads a saved file independently of the catalog and rejects paths outside the directory', async () => {
	const network = deferredFetch();
	const test = setup(
		note(`; @load data.kick ${DIRECTORY} drums/kick.pcm`, `; @load data.other ${DIRECTORY} ../snare.pcm`)
	);
	const selectedUrl = `${DIRECTORY}drums/kick.pcm`;
	await network.wait(CATALOG);
	await network.wait(selectedUrl);
	network.pending.get(CATALOG)!.resolve(new Response(null, { status: 404 }));
	network.finish(selectedUrl, Uint8Array.of(42));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(42)));
	expect(network.fetch).toHaveBeenCalledTimes(2);
	expect(resolveConfigValue(test.state, '', 'data.other')).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives']).toContainEqual(
		expect.objectContaining({ lineNumber: 2, message: expect.stringContaining('inside the directory') })
	);
});

it('shares a download across config paths and unopened project groups, with late schema registration', async () => {
	const network = deferredFetch();
	const test = setup(
		`${note(`; @load data.kick ${URL}`, `; @load data.other ${URL}`)}
entry main
group nested
; @load data.kick ${URL}
groupEnd
entryEnd`,
		false
	);
	const bytes = new Uint8Array(12_289).map((_, index) => index % 256);
	await network.wait(URL);
	network.finish(URL, bytes);
	await vi.waitFor(() =>
		expect(test.state.loadingIndicators).toContainEqual(expect.objectContaining({ status: 'done' }))
	);
	test.schema();
	const loaded = resolveConfigValue(test.state, '', 'data.kick');
	expect(loaded).toEqual(bytes);
	expect(resolveConfigValue(test.state, '', 'data.other')).toBe(loaded);
	expect(resolveConfigValue(test.state, 'nested', 'data.kick')).toBe(loaded);
	expect(network.fetch).toHaveBeenCalledOnce();
});

it('cancels URLs no longer in use and ignores their late responses', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @load data.kick ${URL}`));
	await network.wait(URL);
	test.edit(`; @load data.kick ${OTHER}`);
	await network.wait(OTHER);
	expect(network.pending.get(URL)?.signal.aborted).toBe(true);
	network.finish(URL, new Uint8Array([1]));
	network.finish(OTHER, new Uint8Array([2]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	expect(test.state.loadingIndicators).toContainEqual(
		expect.objectContaining({ id: `load:${URL}`, status: 'cancelled' })
	);
	test.edit();
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	test.edit(`; @load data.kick ${OTHER}`);
	await vi.waitFor(() => expect(network.fetch).toHaveBeenCalledTimes(3));
	test.uninstall();
	expect(network.pending.get(OTHER)?.signal.aborted).toBe(true);
});

it('reuses completed downloads while they are referenced, including project replacement', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @load data.kick ${URL}`));
	await network.wait(URL);
	network.finish(URL, new Uint8Array([7]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(7)));
	const loaded = resolveConfigValue(test.state, '', 'data.kick');
	test.load(note(`; @load data.snare ${URL}`));
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBe(loaded);
	expect(network.fetch).toHaveBeenCalledOnce();
	test.uninstall();
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBeUndefined();
});

it('uses the normal source precedence with inline config, including a URL behind a long argument reference', async () => {
	const network = deferredFetch();
	const longUrl = `${URL}?version=${'1'.repeat(100)}`;
	const test = setup(note('; @config data.kick AQ==', `; @load data.kick ${longUrl}`));
	expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1));
	await network.wait(longUrl);
	network.finish(longUrl, new Uint8Array([2]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	test.edit(`; @load data.kick ${longUrl}`, '; @config data.kick Aw==');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(3));
	expect(resolveConfigSource(test.state, '', 'data.kick')).toMatchObject({
		providerId: 'config-directive',
		writable: true,
	});
	expect(network.fetch).toHaveBeenCalledOnce();
});

it('reports failed or malformed loads without supplying a value', async () => {
	const network = deferredFetch();
	const test = setup(note('; @load data.incomplete', `; @load data.missing ${URL}`));
	await network.wait(URL);
	network.pending.get(URL)!.resolve(new Response(null, { status: 404 }));
	await vi.waitFor(() =>
		expect(test.state.loadingIndicators).toContainEqual(expect.objectContaining({ status: 'failed' }))
	);
	const errors = test.state.codeErrors['runtime-directives'];
	expect(errors).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ lineNumber: 1, message: expect.stringContaining('requires <path> <url>') }),
			expect.objectContaining({ lineNumber: 2, message: expect.stringContaining('404') }),
		])
	);
	expect(resolveConfigValue(test.state, '', 'data.missing')).toBeUndefined();
	expect(network.fetch).toHaveBeenCalledOnce();
});

it('ignores unresolved long references and leaves their diagnostic to core', async () => {
	const network = deferredFetch();
	const test = setup(note('; @load data.missing [long:91]', `; @load [long:92] ${OTHER}`, `; @load data.kick ${URL}`));
	await network.wait(URL);
	expect(network.fetch).toHaveBeenCalledOnce();
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toEqual([
		'Unknown directive argument [long:91]',
		'Unknown directive argument [long:92]',
	]);
	network.finish(URL, Uint8Array.of(1));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1)));
});

it('uses resolved URLs for request sharing, cache lookup and source serialization', async () => {
	const network = deferredFetch();
	const match = vi.fn().mockResolvedValue(undefined);
	const put = vi.fn().mockResolvedValue(undefined);
	vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue({ match, put }) });
	const base = 'https://example.com/samples';
	const url = `${base}/kick.pcm`;
	const test = setup(note(`; @config load.baseUrl ${base}`, '; @load data.kick kick.pcm', `; @load data.other ${url}`));
	await network.wait(url);
	expect(network.fetch).toHaveBeenCalledOnce();
	expect(match).toHaveBeenCalledExactlyOnceWith(url);
	network.finish(url, Uint8Array.of(1, 2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1, 2)));
	expect(resolveConfigValue(test.state, '', 'data.other')).toBe(resolveConfigValue(test.state, '', 'data.kick'));
	expect(put).toHaveBeenCalledWith(url, expect.any(Response));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toContain(
		'; @load data.kick kick.pcm'
	);
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
});

it('resolves group-local bases independently and uses the browser page when a group has none', async () => {
	const network = deferredFetch();
	const root = 'https://assets.example/root/kick.pcm';
	const child = 'https://assets.example/child/kick.pcm';
	const page = 'https://editor.example/editor/kick.pcm';
	const test = setup(
		`${note('; @config load.baseUrl https://assets.example/root/', '; @load data.kick kick.pcm')}
entry main
group nested
; @config load.baseUrl https://assets.example/child
; @load data.kick kick.pcm
groupEnd
group sibling
; @load data.kick kick.pcm
groupEnd
entryEnd`
	);
	await Promise.all([network.wait(root), network.wait(child), network.wait(page)]);
	expect(network.fetch).toHaveBeenCalledTimes(3);
	network.finish(root, Uint8Array.of(1));
	network.finish(child, Uint8Array.of(2));
	network.finish(page, Uint8Array.of(3));
	await vi.waitFor(() => {
		expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1));
		expect(resolveConfigValue(test.state, 'nested', 'data.kick')).toEqual(Uint8Array.of(2));
		expect(resolveConfigValue(test.state, 'sibling', 'data.kick')).toEqual(Uint8Array.of(3));
	});
});

it('updates relative loads when the base changes, cancels stale requests and retains absolute loads', async () => {
	const network = deferredFetch();
	const first = 'https://assets.example/old/kick.pcm';
	const second = 'https://assets.example/new/kick.pcm';
	const absolute = 'https://other.example/other.pcm';
	const test = setup(
		note(
			'; @config load.baseUrl https://assets.example/old',
			'; @load data.kick kick.pcm',
			`; @load data.other ${absolute}`
		)
	);
	await Promise.all([network.wait(first), network.wait(absolute)]);
	network.finish(absolute, Uint8Array.of(9));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.other')).toEqual(Uint8Array.of(9)));
	const retained = resolveConfigValue(test.state, '', 'data.other');
	const walk = vi.spyOn(editorState, 'walkProjectBlocks');
	onTestFinished(() => walk.mockRestore());
	test.edit(
		'; @config load.baseUrl https://assets.example/new',
		'; @load data.kick kick.pcm',
		`; @load data.other ${absolute}`
	);
	expect(walk).toHaveBeenCalledOnce();
	await network.wait(second);
	expect(network.pending.get(first)?.signal.aborted).toBe(true);
	network.finish(first, Uint8Array.of(1));
	network.finish(second, Uint8Array.of(2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	const loaded = resolveConfigValue(test.state, '', 'data.kick');
	test.edit(
		'; @config load.baseUrl https://assets.example/new/',
		'; @load data.kick ./kick.pcm',
		`; @load data.other ${absolute}`
	);
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBe(loaded);
	expect(resolveConfigValue(test.state, '', 'data.other')).toBe(retained);
	expect(network.fetch).toHaveBeenCalledTimes(3);
});

it('refreshes completed values when a base is removed and reports unresolvable relative URLs', async () => {
	const network = deferredFetch();
	const first = 'https://assets.example/kick.pcm';
	const page = 'https://editor.example/editor/kick.pcm';
	const test = setup(note('; @config load.baseUrl https://assets.example/', '; @load data.kick kick.pcm'));
	await network.wait(first);
	network.finish(first, Uint8Array.of(1));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1)));
	test.edit('; @load data.kick kick.pcm');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	await network.wait(page);
	network.finish(page, Uint8Array.of(2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	test.edit('; @config load.baseUrl http://[', '; @load data.kick kick.pcm');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toContain(
		"@load: cannot resolve URL 'kick.pcm'"
	);
	expect(network.fetch).toHaveBeenCalledTimes(2);
});
