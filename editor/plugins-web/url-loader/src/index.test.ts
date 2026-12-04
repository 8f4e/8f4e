import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { resolveConfigSource, resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { urlLoaderPlugin } from './index';

const URL = 'https://example.com/kick.pcm';
const OTHER = 'https://example.com/snare.pcm';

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
				schema: { type: 'object', additionalProperties: { oneOf: [{ type: 'string' }, { type: 'binary' }] } },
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
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBe('AQ==');
	await network.wait(longUrl);
	network.finish(longUrl, new Uint8Array([2]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	test.edit(`; @load data.kick ${longUrl}`, '; @config data.kick Aw==');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBe('Aw==');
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
			expect.objectContaining({ lineNumber: 1, message: expect.stringContaining('requires exactly 2') }),
			expect.objectContaining({ lineNumber: 2, message: expect.stringContaining('404') }),
		])
	);
	expect(resolveConfigValue(test.state, '', 'data.missing')).toBeUndefined();
	expect(network.fetch).toHaveBeenCalledOnce();
});
