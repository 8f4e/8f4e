import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import * as editorState from '@8f4e/editor-state';
import { resolveConfigSource, resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { textToGlyphIds } from '@8f4e/web-ui';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { urlLoaderPlugin } from './index';

const DIRECTORY = 'https://example.com/samples/';
const CATALOG = `${DIRECTORY}index.uri`;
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

function uriList(...urls: string[]) {
	return new Response(['# Available files', '', ...urls, ''].join('\r\n'), {
		headers: { 'Content-Type': 'text/uri-list' },
	});
}

function chooseFile(test: ReturnType<typeof setup>, fileIndex = 0, pickerIndex = 0) {
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	const focusTarget = block.gaps[pickerIndex].focusTarget!;
	test.store.set('editorMode', 'edit');
	editorState.claimGapFocus(test.store, block, focusTarget);
	for (const key of [...Array<string>(fileIndex).fill('ArrowDown'), 'Enter']) {
		test.events.dispatch('focusedGapKeyDown', {
			codeBlock: block,
			focusTarget,
			key,
			ctrlKey: false,
			metaKey: false,
			altKey: false,
			shiftKey: false,
			leaveFocus: vi.fn(),
		});
	}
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
	const test = setup(note(`; @loadUrl data.kick ${URL}`));
	const revision = test.state.compilerInputRevision;
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'data.kick')).toMatchObject({ providerId: 'url-loader', pending: true });
	expect(test.state.loadingIndicators).toContainEqual(
		expect.objectContaining({ id: `load:${URL}`, message: 'Loading data.kick...', status: 'loading' })
	);
	await network.wait(URL);
	network.finish(URL, new Uint8Array([0, 1, 255]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(0, 1, 255)));
	expect(resolveConfigSource(test.state, '', 'data.kick')).toMatchObject({ providerId: 'url-loader', writable: false });
	expect(resolveConfigSource(test.state, '', 'data.kick')?.pending).toBeFalsy();
	expect(test.store.setConfigValue('', 'data.kick', Uint8Array.of(0, 0, 0))).toBe(false);
	expect(test.state.compilerInputRevision).toBe(revision);
	expect(test.state.loadingIndicators).toContainEqual(expect.objectContaining({ id: `load:${URL}`, status: 'done' }));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toEqual([
		'note assets',
		`; @loadUrl data.kick ${URL}`,
		'noteEnd',
	]);
});

it('distinguishes a downloaded empty file from a pending declaration', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @loadUrl data.kick ${URL}`));
	expect(resolveConfigSource(test.state, '', 'data.kick')?.pending).toBe(true);
	await network.wait(URL);
	network.finish(URL, new Uint8Array());
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(new Uint8Array()));
	expect(resolveConfigSource(test.state, '', 'data.kick')?.pending).toBeFalsy();
});

it('shares one catalog and loads just the file selected by the URL', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @loadUrl data.kick ${DIRECTORY} browse`, `; @loadUrl data.snare ${DIRECTORY} browse`));
	await network.wait(CATALOG);
	expect(network.fetch).toHaveBeenCalledOnce();
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	network.pending.get(CATALOG)!.resolve(uriList(`${DIRECTORY}kick.pcm`, `${DIRECTORY}snare.pcm`));

	const selectedUrl = `${DIRECTORY}kick.pcm`;
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps[0].heightInRows).toBe(3));
	chooseFile(test);
	await network.wait(selectedUrl);
	network.finish(selectedUrl, Uint8Array.of(7, 9));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(7, 9)));
	expect(network.fetch).toHaveBeenCalledTimes(2);
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'data.snare')?.pending).toBe(true);
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toEqual([
		'note assets',
		`; @loadUrl data.kick ${selectedUrl} browse`,
		`; @loadUrl data.snare ${DIRECTORY} browse`,
		'noteEnd',
	]);
});

it('scrolls one file per scrollbar button press and stops at both ends', async () => {
	const network = deferredFetch();
	const { events, state, store, renderRegistry } = setup(note(`; @loadUrl data.kick ${DIRECTORY} browse`));
	const files = Array.from({ length: 8 }, (_, index) => `file-${index}.pcm`);
	await network.wait(CATALOG);
	network.pending.get(CATALOG)!.resolve(uriList(...files.map(file => DIRECTORY + file)));
	const block = state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps[0].heightInRows).toBe(6));
	store.set('editorMode', 'edit');

	const draw = createDrawContextMock();
	const memoryViews = createTestMemoryViews();
	const { hGrid, vGrid } = state.viewport;
	const drawRows = () => {
		draw.clear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock: block, memoryViews });
		return draw.drawGlyphs.mock.calls
			.filter(([x, y]) => x === vGrid && y >= hGrid)
			.map(([, , glyphs]) => String.fromCharCode(...glyphs));
	};
	const press = (row: number) => {
		const relativeX = block.width - vGrid;
		const relativeY = (block.gaps[0].startGridRow + row) * hGrid + 1;
		const x = block.x - state.viewport.x + relativeX;
		const y = block.y - state.viewport.y + relativeY;
		const event = { codeBlock: block, x, y, relativeX, relativeY, buttons: 1, stopPropagation: false };
		events.dispatch('codeBlockPointerDown', event);
		expect(event.stopPropagation).toBe(true);
		const pointer = { x, y, buttons: 0, movementX: 0, movementY: 0, canvasWidth: 0, canvasHeight: 0, altKey: false };
		events.dispatch('pointerup', { ...pointer, stopPropagation: false });
	};

	expect(drawRows()).toEqual(files.slice(0, 5));
	expect(draw.drawGlyphs.mock.calls.map(([, y, glyphs]) => [y, glyphs])).toEqual(
		expect.arrayContaining([
			[hGrid, textToGlyphIds('▲')],
			[5 * hGrid, textToGlyphIds('▼')],
		])
	);

	for (const [row, firstFile] of [
		[1, 0],
		[5, 1],
		[5, 2],
		[5, 3],
		[5, 3],
		[1, 2],
		[1, 1],
		[1, 0],
		[1, 0],
	]) {
		press(row);
		expect(drawRows()).toEqual(files.slice(firstFile, firstFile + 5));
	}
	expect(network.fetch.mock.calls.map(([url]) => url)).toEqual([CATALOG]);
});

it.each([
	{ selectedUrl: `${DIRECTORY}drums/snare.pcm`, reference: 'drums/snare.pcm' },
	{ selectedUrl: 'https://other.example/files/snare.pcm', reference: 'https://other.example/files/snare.pcm' },
])('selects $selectedUrl from a URI list and preserves its authored URL form', async ({ selectedUrl, reference }) => {
	const network = deferredFetch();
	const folder = `${DIRECTORY}drums/`;
	const index = `${folder}index.uri`;
	const test = setup(note(`; @config loadUrl.baseUrl ${DIRECTORY}`, '; @loadUrl data.kick drums/ browse'));
	await network.wait(index);
	network.pending.get(index)!.resolve(uriList(`${folder}kick.pcm`, selectedUrl));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps[0].heightInRows).toBe(3));

	chooseFile(test, 1);
	await network.wait(selectedUrl);
	network.finish(selectedUrl, Uint8Array.of(8, 6));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(8, 6)));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toContain(
		`; @loadUrl data.kick ${reference} browse`
	);
});

it.each([
	{
		name: 'a file beneath the configured base',
		base: 'https://static.8f4e.com',
		folder: 'https://static.8f4e.com/assets/vgz/',
		selectedUrl: 'https://static.8f4e.com/assets/vgz/file.vgm?x=1#loop',
		reference: 'assets/vgz/file.vgm?x=1#loop',
	},
	{
		name: 'a same-origin file outside the configured directory',
		base: 'https://static.8f4e.com/assets/vgz',
		folder: 'https://static.8f4e.com/assets/vgz/',
		selectedUrl: 'https://static.8f4e.com/assets/vgz-other/file.vgm?x=1#loop',
		reference: 'https://static.8f4e.com/assets/vgz-other/file.vgm?x=1#loop',
	},
])('saves $name after picking from an absolute browse URL', async ({ base, folder, selectedUrl, reference }) => {
	const network = deferredFetch();
	const index = `${folder}index.uri`;
	const test = setup(note(`; @config loadUrl.baseUrl ${base}`, `; @loadUrl data.kick ${folder} browse`));
	await network.wait(index);
	network.pending.get(index)!.resolve(uriList(selectedUrl));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps[0].heightInRows).toBe(2));

	chooseFile(test);
	await network.wait(selectedUrl);
	network.finish(selectedUrl, Uint8Array.of(9, 3));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(9, 3)));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toContain(
		`; @loadUrl data.kick ${reference} browse`
	);
});

it('normalizes the current file once without repeated revisions, history or downloads', async () => {
	const network = deferredFetch();
	const selectedUrl = `${DIRECTORY}kick.pcm`;
	const test = setup(note(`; @config loadUrl.baseUrl ${DIRECTORY}`, `; @loadUrl data.kick ${selectedUrl} browse`));
	await Promise.all([network.wait(CATALOG), network.wait(selectedUrl)]);
	network.pending.get(CATALOG)!.resolve(uriList(selectedUrl));
	network.finish(selectedUrl, Uint8Array.of(7, 9));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => {
		expect(block.gaps[0].heightInRows).toBe(2);
		expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(7, 9));
	});

	chooseFile(test);
	const source = serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')!.code;
	expect(source).toContain('; @loadUrl data.kick kick.pcm browse');
	expect(test.state.projectChange).toMatchObject({ kind: 'edit', history: 'checkpoint' });
	expect(network.fetch).toHaveBeenCalledTimes(2);
	const revision = test.state.compilerInputRevision;
	const historyChange = test.state.projectChange;

	chooseFile(test);
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')!.code).toEqual(source);
	expect(test.state.compilerInputRevision).toBe(revision);
	expect(test.state.projectChange).toBe(historyChange);
	expect(network.fetch).toHaveBeenCalledTimes(2);
});

it('uses cached bytes when a file is selected from a URI list', async () => {
	const network = deferredFetch();
	const selectedUrl = `${DIRECTORY}kick.pcm`;
	const match = vi.fn().mockResolvedValue(new Response(Uint8Array.of(4, 2)));
	vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue({ match, put: vi.fn() }) });
	const test = setup(note(`; @loadUrl data.kick ${DIRECTORY} browse`));
	await network.wait(CATALOG);
	network.pending.get(CATALOG)!.resolve(uriList(selectedUrl));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps[0].heightInRows).toBe(2));

	chooseFile(test);
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(4, 2)));
	expect(match).toHaveBeenCalledWith(selectedUrl);
	expect(network.fetch.mock.calls.map(([url]) => url)).toEqual([CATALOG]);
});

it('switches catalog requests when entering and leaving a project group', async () => {
	const network = deferredFetch();
	const nestedCatalog = 'https://example.com/nested/index.uri';
	const test = setup(
		`${note(`; @loadUrl data.root ${DIRECTORY} browse`)}
entry main
group nested
${note('; @config loadUrl.baseUrl https://example.com/nested/', '; @loadUrl data.child ./ browse')}
groupEnd
entryEnd`
	);
	await network.wait(CATALOG);
	const rootRequest = network.pending.get(CATALOG)!;
	expect(network.fetch.mock.calls.map(([url]) => url)).toEqual([CATALOG]);

	test.events.dispatch('openProjectGroup', {
		codeBlock: test.state.project.activeLevel.blocks.find(block => block.name === 'nested')!,
	});
	await network.wait(nestedCatalog);
	expect(rootRequest.signal.aborted).toBe(true);
	const nestedRequest = network.pending.get(nestedCatalog)!;

	test.events.dispatch('goToParentProjectGroup');
	await vi.waitFor(() =>
		expect(network.fetch.mock.calls.map(([url]) => url)).toEqual([CATALOG, nestedCatalog, CATALOG])
	);
	expect(nestedRequest.signal.aborted).toBe(true);
	network.pending.get(CATALOG)!.resolve(uriList(`${DIRECTORY}kick.pcm`));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps).toMatchObject([{ sourceLineIndex: 1, heightInRows: 2 }]));
});

it('requests only settled catalog URLs when a replacement changes the relative base', async () => {
	const network = deferredFetch();
	const previous = 'https://editor.example/editor/before/drums/index.uri';
	const replacement = 'https://editor.example/editor/after/drums/index.uri';
	const project = (base: string) => note(`; @config loadUrl.baseUrl ${base}`, '; @loadUrl data.kick drums/ browse');
	const test = setup(project('./before/'));
	await network.wait(previous);

	test.load(project('./after/'));
	await network.wait(replacement);
	expect(network.pending.get(previous)?.signal.aborted).toBe(true);
	expect(network.fetch.mock.calls.map(([url]) => url)).toEqual([previous, replacement]);
	network.pending.get(replacement)!.resolve(uriList('https://editor.example/editor/after/drums/kick.pcm'));
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	await vi.waitFor(() => expect(block.gaps).toMatchObject([{ sourceLineIndex: 2, heightInRows: 2 }]));
});

it('opens a catalog only when the browse flag is present', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @loadUrl data.root ${DIRECTORY}`, `; @loadUrl data.picker ${DIRECTORY} browse`));
	await network.wait(DIRECTORY);
	await network.wait(CATALOG);
	network.finish(DIRECTORY, Uint8Array.of(42));
	network.pending.get(CATALOG)!.resolve(uriList());
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.root')).toEqual(Uint8Array.of(42)));
	expect(resolveConfigValue(test.state, '', 'data.picker')).toBeUndefined();
});

it('loads a saved file and reads the catalog in its own folder', async () => {
	const network = deferredFetch();
	const folder = `${DIRECTORY}drums/`;
	const file = `${folder}kick.pcm`;
	const index = `${folder}index.uri`;
	const test = setup(
		note(
			`; @config loadUrl.baseUrl ${DIRECTORY}`,
			'; @loadUrl data.kick drums/kick.pcm browse',
			`; @loadUrl data.other ${file} list`
		)
	);
	await network.wait(index);
	await network.wait(file);
	network.pending.get(index)!.resolve(new Response(null, { status: 404 }));
	network.finish(file, Uint8Array.of(42));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(42)));
	expect(network.fetch.mock.calls.map(([url]) => url).sort()).toEqual([index, file].sort());
	expect(resolveConfigValue(test.state, '', 'data.other')).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'data.other')).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives']).toContainEqual(
		expect.objectContaining({ lineNumber: 3, message: expect.stringContaining('[browse]') })
	);
});

it('shares a download across config paths and unopened project groups, with late schema registration', async () => {
	const network = deferredFetch();
	const test = setup(
		`${note(`; @loadUrl data.kick ${URL}`, `; @loadUrl data.other ${URL}`)}
entry main
group nested
; @loadUrl data.kick ${URL}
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
	const test = setup(note(`; @loadUrl data.kick ${URL}`));
	await network.wait(URL);
	test.edit(`; @loadUrl data.kick ${OTHER}`);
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
	test.edit(`; @loadUrl data.kick ${OTHER}`);
	await vi.waitFor(() => expect(network.fetch).toHaveBeenCalledTimes(3));
	test.uninstall();
	expect(network.pending.get(OTHER)?.signal.aborted).toBe(true);
});

it('reuses completed downloads while they are referenced, including project replacement', async () => {
	const network = deferredFetch();
	const test = setup(note(`; @loadUrl data.kick ${URL}`));
	await network.wait(URL);
	network.finish(URL, new Uint8Array([7]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(7)));
	const loaded = resolveConfigValue(test.state, '', 'data.kick');
	test.load(note(`; @loadUrl data.snare ${URL}`));
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBe(loaded);
	expect(network.fetch).toHaveBeenCalledOnce();
	test.uninstall();
	expect(resolveConfigValue(test.state, '', 'data.snare')).toBeUndefined();
});

it('uses the normal source precedence with inline config, including a URL behind a long argument reference', async () => {
	const network = deferredFetch();
	const longUrl = `${URL}?version=${'1'.repeat(100)}`;
	const test = setup(note('; @config data.kick AQ==', `; @loadUrl data.kick ${longUrl}`));
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'data.kick')?.pending).toBe(true);
	await network.wait(longUrl);
	network.finish(longUrl, new Uint8Array([2]));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	test.edit(`; @loadUrl data.kick ${longUrl}`, '; @config data.kick Aw==');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(3));
	expect(resolveConfigSource(test.state, '', 'data.kick')).toMatchObject({
		providerId: 'config-directive',
		writable: true,
	});
	expect(network.fetch).toHaveBeenCalledOnce();
});

it('reports failed or malformed loads without supplying a value', async () => {
	const network = deferredFetch();
	const test = setup(note('; @loadUrl data.incomplete', `; @loadUrl data.missing ${URL}`));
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
	expect(resolveConfigSource(test.state, '', 'data.missing')?.pending).toBe(true);
	expect(resolveConfigSource(test.state, '', 'data.incomplete')).toBeUndefined();
	expect(network.fetch).toHaveBeenCalledOnce();
});

it('ignores unresolved long references and leaves their diagnostic to core', async () => {
	const network = deferredFetch();
	const test = setup(
		note('; @loadUrl data.missing [long:91]', `; @loadUrl [long:92] ${OTHER}`, `; @loadUrl data.kick ${URL}`)
	);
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
	const test = setup(
		note(`; @config loadUrl.baseUrl ${base}`, '; @loadUrl data.kick kick.pcm', `; @loadUrl data.other ${url}`)
	);
	await network.wait(url);
	expect(network.fetch).toHaveBeenCalledOnce();
	expect(match).toHaveBeenCalledExactlyOnceWith(url);
	network.finish(url, Uint8Array.of(1, 2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1, 2)));
	expect(resolveConfigValue(test.state, '', 'data.other')).toBe(resolveConfigValue(test.state, '', 'data.kick'));
	expect(put).toHaveBeenCalledWith(url, expect.any(Response));
	expect(serializeToProject(test.state).notes.find(block => block.code[0] === 'note assets')?.code).toContain(
		'; @loadUrl data.kick kick.pcm'
	);
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
});

it('resolves group-local bases independently and uses the browser page when a group has none', async () => {
	const network = deferredFetch();
	const root = 'https://assets.example/root/kick.pcm';
	const child = 'https://assets.example/child/kick.pcm';
	const page = 'https://editor.example/editor/kick.pcm';
	const test = setup(
		`${note('; @config loadUrl.baseUrl https://assets.example/root/', '; @loadUrl data.kick kick.pcm')}
entry main
group nested
; @config loadUrl.baseUrl https://assets.example/child
; @loadUrl data.kick kick.pcm
groupEnd
group sibling
; @loadUrl data.kick kick.pcm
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
			'; @config loadUrl.baseUrl https://assets.example/old',
			'; @loadUrl data.kick kick.pcm',
			`; @loadUrl data.other ${absolute}`
		)
	);
	await Promise.all([network.wait(first), network.wait(absolute)]);
	network.finish(absolute, Uint8Array.of(9));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.other')).toEqual(Uint8Array.of(9)));
	const retained = resolveConfigValue(test.state, '', 'data.other');
	const walk = vi.spyOn(editorState, 'walkProjectBlocks');
	onTestFinished(() => walk.mockRestore());
	test.edit(
		'; @config loadUrl.baseUrl https://assets.example/new',
		'; @loadUrl data.kick kick.pcm',
		`; @loadUrl data.other ${absolute}`
	);
	expect(walk).toHaveBeenCalledOnce();
	await network.wait(second);
	expect(network.pending.get(first)?.signal.aborted).toBe(true);
	network.finish(first, Uint8Array.of(1));
	network.finish(second, Uint8Array.of(2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	const loaded = resolveConfigValue(test.state, '', 'data.kick');
	test.edit(
		'; @config loadUrl.baseUrl https://assets.example/new/',
		'; @loadUrl data.kick ./kick.pcm',
		`; @loadUrl data.other ${absolute}`
	);
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBe(loaded);
	expect(resolveConfigValue(test.state, '', 'data.other')).toBe(retained);
	expect(network.fetch).toHaveBeenCalledTimes(3);
});

it('refreshes completed values when a base is removed and reports unresolvable relative URLs', async () => {
	const network = deferredFetch();
	const first = 'https://assets.example/kick.pcm';
	const page = 'https://editor.example/editor/kick.pcm';
	const test = setup(note('; @config loadUrl.baseUrl https://assets.example/', '; @loadUrl data.kick kick.pcm'));
	await network.wait(first);
	network.finish(first, Uint8Array.of(1));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(1)));
	test.edit('; @loadUrl data.kick kick.pcm');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	await network.wait(page);
	network.finish(page, Uint8Array.of(2));
	await vi.waitFor(() => expect(resolveConfigValue(test.state, '', 'data.kick')).toEqual(Uint8Array.of(2)));
	test.edit('; @config loadUrl.baseUrl http://[', '; @loadUrl data.kick kick.pcm');
	expect(resolveConfigValue(test.state, '', 'data.kick')).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives'].map(error => error.message)).toContain(
		"@loadUrl: cannot resolve URL 'kick.pcm'"
	);
	expect(network.fetch).toHaveBeenCalledTimes(2);
});
