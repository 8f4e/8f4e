import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import { resolveMemoryTarget } from '@8f4e/editor-state/memory';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUrlAssetsPlugin } from './index';

vi.mock('@8f4e/editor-state/memory', { spy: true });

const SOURCE = `8f4e/v1
note config
; @config urlAssets.sound.url https://example.com/sample.pcm
; @config urlAssets.sound.memory player:buffer
noteEnd
entry main
module player
int[] buffer 4
moduleEnd
module preview
int[] buffer 4
moduleEnd
entryEnd`;

const cleanups: Array<() => void> = [];
const fetchMock = vi.fn<typeof fetch>();

async function setup({ source = SOURCE, installed = true, withMemory = true, compile = true } = {}) {
	const { events, store, state, install, publishCompileResult, dispose } = createPluginTestHarness();
	cleanups.push(dispose);
	events.dispatch('enterEditMode');
	const memory = new Uint8Array(65536);
	const getMemoryBytes = vi.fn<() => Uint8Array | undefined>(() => (withMemory ? memory : undefined));
	const disposePlugin = installed ? install(createUrlAssetsPlugin({ getMemoryBytes })) : () => {};
	const project = parseProjectSource(source);
	events.dispatch('loadProject', { project });
	events.dispatch('enterEditMode');
	if (compile) {
		const { compiled, inputRevision } = await compileCurrentProject(state);
		publishCompileResult(compiled, inputRevision);
	}
	const env = () => state.project.rootLevel.blocks.find(block => block.name === 'env')!;
	const editConfig = (update: (code: string[]) => string[]) => {
		const codeBlock = state.project.rootLevel.blocks.find(block => block.name === 'config')!;
		applyCodeBlockSourceEdits(store, [{ codeBlock, code: update(codeBlock.code) }]);
	};
	return {
		events,
		store,
		state,
		memory,
		getMemoryBytes,
		install,
		disposePlugin,
		env,
		editConfig,
		publishCompileResult,
	};
}

beforeEach(() => {
	fetchMock.mockReset().mockImplementation(async () => new Response(new Uint8Array([1, 2, 3, 4, 5, 6])));
	vi.mocked(resolveMemoryTarget).mockClear();
	vi.stubGlobal('fetch', fetchMock);
	vi.stubGlobal('caches', undefined);
});

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('URL assets plugin', () => {
	it('loads identical asset IDs into independent root, group and nested environments', async () => {
		fetchMock.mockImplementation(async url => {
			const bytes = String(url).includes('root.example.com') ? [1, 2] : [3, 4, 5];
			return new Response(new Uint8Array(bytes));
		});
		const test = await setup({
			compile: false,
			source: `8f4e/v1
note settings
; @config urlAssets.baseUrl https://root.example.com/
; @config urlAssets.sound.path sample.pcm
; @config urlAssets.sound.memory player:buffer
noteEnd
entry main
module player
use env
int8[] buffer ASSET_SOUND_SIZE
moduleEnd
group left
; @config urlAssets.baseUrl https://left.example.com/
entry main
module player
; @config urlAssets.sound.path sample.pcm
; @config urlAssets.sound.memory buffer
use env
int8[] buffer ASSET_SOUND_SIZE
moduleEnd
group nested
entry main
module player
; @config urlAssets.sound.url https://left.example.com/sample.pcm
; @config urlAssets.sound.memory player:buffer
use env
int8[] buffer ASSET_SOUND_SIZE
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`,
		});
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.every(indicator => indicator.status === 'done')).toBe(true)
		);
		const root = test.state.project.rootLevel;
		const left = root.blocks.find(block => block.name === 'left')!.childLevel!;
		const nested = left.blocks.find(block => block.name === 'nested')!.childLevel!;
		expect(test.env().code.filter(line => line.startsWith('const ASSET_'))).toEqual(['const ASSET_SOUND_SIZE 2']);
		expect(left.blocks.find(block => block.name === 'env')!.code).toContain('const ASSET_SOUND_SIZE 3');
		expect(nested.blocks.find(block => block.name === 'env')!.code).toContain('const ASSET_SOUND_SIZE 3');
		expect(Object.keys(test.state.envConstantContributions.urlAssets)).toEqual(['', 'left', 'left/nested']);
		expect(test.state.codeErrors['runtime-directives']).toEqual([]);
		expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
			'https://root.example.com/sample.pcm',
			'https://left.example.com/sample.pcm',
		]);
		expect(test.state.loadingIndicators.map(indicator => indicator.id)).toEqual([
			'asset:sound',
			'asset:left/sound',
			'asset:left/nested/sound',
		]);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision);
		for (const [moduleId, bytes] of [
			['player', [1, 2]],
			['left/player', [3, 4, 5]],
			['left/nested/player', [3, 4, 5]],
		] as const) {
			const target = compiled.memoryPlan.modules[moduleId].memory.buffer;
			expect(target.numberOfElements).toBe(bytes.length);
			expect([...test.memory.slice(target.byteAddress, target.byteAddress + bytes.length)]).toEqual(bytes);
		}
	});

	it('resolves group-local memory exposures and does not inherit a parent base URL', async () => {
		vi.stubGlobal('location', { href: 'https://example.com/editor/' });
		const test = await setup({
			source: `8f4e/v1
note settings
; @config urlAssets.baseUrl https://root.example.com/
noteEnd
entry main
group outer
note config
; @config urlAssets.sound.path sample.pcm
; @config urlAssets.sound.memory inner:out
noteEnd
entry main
group inner
expose out &player:buffer
entry main
module player
int8[] buffer 16
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`,
		});
		await vi.waitFor(() => expect(test.state.loadingIndicators[0]?.status).toBe('done'));
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith('sample.pcm', { signal: expect.any(AbortSignal) });
		const target = test.state.compiler.result.memoryPlan.modules['outer/inner/player'].memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(Object.keys(test.state.envConstantContributions.urlAssets)).toEqual(['outer']);
	});

	it('lets reusable group instances configure the same asset ID independently', async () => {
		fetchMock.mockImplementation(
			async url => new Response(new Uint8Array(String(url).includes('left.pcm') ? [1] : [2, 3]))
		);
		const test = await setup({
			compile: false,
			source: `8f4e/v1
template sampler
entry main
module player
; @config urlAssets.sound.memory buffer
use env
int8[] buffer ASSET_SOUND_SIZE
moduleEnd
entryEnd
templateEnd
entry main
group left use sampler
; @config urlAssets.sound.url https://example.com/left.pcm
groupEnd
group right use sampler
; @config urlAssets.sound.url https://example.com/right.pcm
groupEnd
entryEnd`,
		});
		await vi.waitFor(() => {
			expect(test.state.envConstantContributions.urlAssets?.left).toContain('const ASSET_SOUND_SIZE 1');
			expect(test.state.envConstantContributions.urlAssets?.right).toContain('const ASSET_SOUND_SIZE 2');
		});
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision);
		for (const [moduleId, bytes] of [
			['left/player', [1]],
			['right/player', [2, 3]],
		] as const) {
			const target = compiled.memoryPlan.modules[moduleId].memory.buffer;
			expect(target.numberOfElements).toBe(bytes.length);
			expect([...test.memory.slice(target.byteAddress, target.byteAddress + bytes.length)]).toEqual(bytes);
		}
	});

	it('cancels only the removed group asset and reuses bytes on a surviving group rename', async () => {
		let finish!: (response: Response) => void;
		fetchMock.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finish = resolve;
				})
		);
		const groupSource = (name: string) => `group ${name}
note config
; @config urlAssets.sound.url https://example.com/shared.pcm
; @config urlAssets.sound.memory player:buffer
noteEnd
entry main
module player
int8[] buffer 16
moduleEnd
entryEnd
groupEnd`;
		const test = await setup({
			source: `8f4e/v1\nentry main\n${groupSource('left')}\n${groupSource('right')}\nentryEnd`,
		});
		const root = test.state.project.rootLevel;
		const left = root.blocks.find(block => block.name === 'left')!;
		const right = root.blocks.find(block => block.name === 'right')!;
		test.store.projectTransactions.apply({ deletes: [left] });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
		expect(test.state.loadingIndicators).toMatchObject([
			{ id: 'asset:left/sound', status: 'cancelled' },
			{ id: 'asset:right/sound', status: 'loading' },
		]);
		finish(new Response(new Uint8Array([9, 8, 7])));
		await vi.waitFor(() =>
			expect(test.state.envConstantContributions.urlAssets?.right).toContain('const ASSET_SOUND_SIZE 3')
		);
		expect(test.state.envConstantContributions.urlAssets.left).toBeUndefined();
		test.store.projectTransactions.apply({ updates: [{ codeBlock: right, code: ['group renamed', 'groupEnd'] }] });
		expect(test.state.envConstantContributions.urlAssets.right).toBeUndefined();
		expect(test.state.envConstantContributions.urlAssets.renamed).toContain('const ASSET_SOUND_SIZE 3');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision);
		const target = compiled.memoryPlan.modules['renamed/player'].memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 3)]).toEqual([9, 8, 7]);
	});

	it.each([
		['https://example.com/samples', 'sample.pcm', 'https://example.com/samples/sample.pcm'],
		['https://example.com/samples/', 'sample.pcm', 'https://example.com/samples/sample.pcm'],
		['https://example.com/samples', '/sample.pcm', 'https://example.com/samples/sample.pcm'],
		['https://example.com/samples/', '/sample.pcm', 'https://example.com/samples/sample.pcm'],
		['/samples/', 'kit/sample.pcm?version=1', '/samples/kit/sample.pcm?version=1'],
		[undefined, '../samples/sample.pcm', '../samples/sample.pcm'],
	])('loads a path using base URL %s and path %s', async (baseUrl, path, url) => {
		vi.stubGlobal('location', { href: 'https://example.com/editor/' });
		const source = SOURCE.replace(
			'; @config urlAssets.sound.url https://example.com/sample.pcm',
			[...(baseUrl ? [`; @config urlAssets.baseUrl ${baseUrl}`] : []), `; @config urlAssets.sound.path ${path}`].join(
				'\n'
			)
		);
		const test = await setup({ source });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.codeErrors['runtime-directives']).toEqual([]);
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, { signal: expect.any(AbortSignal) });
		expect(test.env().code).toContain("; 'sample.pcm'");
		const target = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it('prefers a standalone URL over a path and retains it when the base URL changes', async () => {
		const source = SOURCE.replace(
			'note config',
			`note config
; @config urlAssets.baseUrl https://cdn.example.com/samples/
; @config urlAssets.sound.path other.pcm`
		);
		const test = await setup({ source });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.codeErrors['runtime-directives']).toEqual([]);
		const indicator = test.state.loadingIndicators[0];
		test.editConfig(code => code.map(line => line.replace('cdn.example.com', 'other.example.com')));
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://example.com/sample.pcm', {
			signal: expect.any(AbortSignal),
		});
		expect(test.state.loadingIndicators[0]).toBe(indicator);
	});

	it.each(['changed', 'removed'])('replaces pending path downloads when the base URL is %s', async action => {
		vi.stubGlobal('location', { href: 'https://example.com/editor/' });
		const completions = new Map<string, (response: Response) => void>();
		fetchMock.mockImplementation(url => new Promise(resolve => completions.set(String(url), resolve)));
		const source = SOURCE.replace(
			'; @config urlAssets.sound.url https://example.com/sample.pcm',
			`; @config urlAssets.baseUrl https://example.com/samples/
; @config urlAssets.sound.path sample.pcm`
		);
		const test = await setup({ source });
		const oldIndicator = test.state.loadingIndicators[0];
		test.editConfig(code =>
			action === 'changed'
				? code.map(line => line.replace('https://example.com/samples/', 'https://cdn.example.com/'))
				: code.filter(line => !line.includes('@config urlAssets.baseUrl'))
		);
		const url = action === 'changed' ? 'https://cdn.example.com/sample.pcm' : 'sample.pcm';
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['https://example.com/samples/sample.pcm', url])
		);
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
		expect(oldIndicator.status).toBe('cancelled');
		completions.get('https://example.com/samples/sample.pcm')!(new Response(new Uint8Array(20)));
		completions.get(url)!(new Response(new Uint8Array([7, 8])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
		expect(test.env().code).not.toContain('const ASSET_SOUND_SIZE 20');
		const target = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 2)]).toEqual([7, 8]);
	});

	it('retains completed assets when only another asset URL is edited', async () => {
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			`; @config urlAssets.sound.memory player:buffer
; @config urlAssets.preview.url https://example.com/preview.pcm
; @config urlAssets.preview.memory preview:buffer`
		);
		const test = await setup({ source });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 6'));
		const previewIndicator = test.state.loadingIndicators.find(indicator => indicator.id === 'asset:preview');
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		test.memory[preview.byteAddress] = 42;
		let finish!: (response: Response) => void;
		fetchMock.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
		test.editConfig(code => code.map(line => line.replace('sample.pcm', 'new.pcm')));
		expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 6');
		expect(test.env().code).not.toContain('const ASSET_SOUND_SIZE 6');
		expect(test.state.loadingIndicators.find(indicator => indicator.id === 'asset:preview')).toBe(previewIndicator);
		expect(test.memory[preview.byteAddress]).toBe(42);
		await vi.waitFor(() =>
			expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
				'https://example.com/sample.pcm',
				'https://example.com/preview.pcm',
				'https://example.com/new.pcm',
			])
		);
		finish(new Response(new Uint8Array([7, 8])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
		const player = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 2)]).toEqual([7, 8]);
	});

	it('retains unchanged pending downloads and rejects the edited URL result', async () => {
		const completions = new Map<string, (response: Response) => void>();
		fetchMock.mockImplementation(url => new Promise(resolve => completions.set(String(url), resolve)));
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			`; @config urlAssets.sound.memory player:buffer
; @config urlAssets.preview.url https://example.com/preview.pcm
; @config urlAssets.preview.memory preview:buffer`
		);
		const test = await setup({ source });
		const oldSoundIndicator = test.state.loadingIndicators.find(indicator => indicator.id === 'asset:sound');
		const previewIndicator = test.state.loadingIndicators.find(indicator => indicator.id === 'asset:preview');
		test.editConfig(code => code.map(line => line.replace('sample.pcm', 'new.pcm')));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
		expect(oldSoundIndicator?.status).toBe('cancelled');
		expect(test.state.loadingIndicators.find(indicator => indicator.id === 'asset:preview')).toBe(previewIndicator);
		completions.get('https://example.com/sample.pcm')!(new Response(new Uint8Array(20)));
		completions.get('https://example.com/preview.pcm')!(new Response(new Uint8Array([9])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 1'));
		expect(test.env().code.some(line => line.startsWith('const ASSET_SOUND_SIZE'))).toBe(false);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'asset:sound' },
		]);
		completions.get('https://example.com/new.pcm')!(new Response(new Uint8Array([7, 8])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		expect(test.memory[preview.byteAddress]).toBe(9);
	});

	it('copies retained bytes into edited memory destinations without downloading again', async () => {
		const test = await setup();
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		const indicator = test.state.loadingIndicators[0];
		test.editConfig(code => code.map(line => line.replace('player:buffer', 'preview:buffer')));
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		await vi.waitFor(() =>
			expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6])
		);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(test.state.loadingIndicators).toEqual([indicator]);
		expect(test.state.loadingIndicators[0]).toBe(indicator);
	});

	it.each(['pending', 'completed'])('shares a %s download with an asset added during editing', async status => {
		const completed = status === 'completed';
		let finish!: (response: Response) => void;
		fetchMock.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
		const test = await setup();
		if (completed) {
			finish(new Response(new Uint8Array([7, 8])));
			await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
		}
		test.editConfig(code => [
			...code.slice(0, -1),
			'; @config urlAssets.preview.url https://example.com/sample.pcm',
			'; @config urlAssets.preview.memory preview:buffer',
			code.at(-1)!,
		]);
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledOnce();
		if (!completed) {
			test.editConfig(code => code.filter(line => !line.includes('@config urlAssets.sound.')));
			expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(false);
			finish(new Response(new Uint8Array([7, 8])));
		}
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 2'));
		if (!completed) expect(test.env().code.some(line => line.startsWith('const ASSET_SOUND_SIZE'))).toBe(false);
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 2)]).toEqual([7, 8]);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it.each(['remove', 'replace'])('aborts an unused URL when config edits %s its last asset', async action => {
		fetchMock.mockImplementation(
			(_url, options) =>
				new Promise((_resolve, reject) => {
					options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), { once: true });
				})
		);
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		const test = await setup();
		const signal = fetchMock.mock.calls[0][1]?.signal;
		const indicator = test.state.loadingIndicators[0];
		test.editConfig(code =>
			action === 'remove'
				? code.filter(line => !line.includes('@config urlAssets.sound.'))
				: code.map(line => line.replace('sample.pcm', 'new.pcm'))
		);
		expect(signal?.aborted).toBe(true);
		expect(indicator.status).toBe('cancelled');
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(report).not.toHaveBeenCalled();
		expect(test.state.loadingIndicators.some(indicator => indicator.status === 'failed')).toBe(false);
		if (action === 'replace') {
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(false);
		}
	});

	it('keeps a new download when an aborted request for the same URL settles later', async () => {
		const requests: Array<{ finish: (response: Response) => void; fail: (error: Error) => void }> = [];
		fetchMock.mockImplementation(() => new Promise((finish, fail) => requests.push({ finish, fail })));
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		const test = await setup();
		test.editConfig(code => code.map(line => line.replace('sample.pcm', 'new.pcm')));
		await vi.waitFor(() => expect(requests).toHaveLength(2));
		test.editConfig(code => code.map(line => line.replace('new.pcm', 'sample.pcm')));
		await vi.waitFor(() => expect(requests).toHaveLength(3));
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
		expect(fetchMock.mock.calls[1][1]?.signal?.aborted).toBe(true);
		requests[0].fail(new Error('old request finished aborting'));
		await new Promise(resolve => setTimeout(resolve, 0));
		test.editConfig(code => [
			...code.slice(0, -1),
			'; @config urlAssets.preview.url https://example.com/sample.pcm',
			'; @config urlAssets.preview.memory preview:buffer',
			code.at(-1)!,
		]);
		requests[1].finish(new Response(new Uint8Array(20)));
		requests[2].finish(new Response(new Uint8Array([7, 8])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 2'));
		expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2');
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect(report).not.toHaveBeenCalled();
	});

	it('starts independent URLs together and reuses accepted destination resolutions as fetches complete', async () => {
		const completions = new Map<string, (response: Response) => void>();
		fetchMock.mockImplementation(url => new Promise(resolve => completions.set(String(url), resolve)));
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			`; @config urlAssets.sound.memory player:buffer
; @config urlAssets.preview.url https://example.com/preview.pcm
; @config urlAssets.preview.memory preview:buffer`
		);
		const test = await setup({ source });
		const resolveTargets = vi.mocked(resolveMemoryTarget);
		expect(resolveTargets.mock.calls.map(([, , memoryId]) => memoryId).sort()).toEqual([
			'player:buffer',
			'preview:buffer',
		]);
		resolveTargets.mockClear();
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'asset:sound', message: 'Loading sound...', status: 'loading' },
			{ id: 'asset:preview', message: 'Loading preview...', status: 'loading' },
		]);
		completions.get('https://example.com/preview.pcm')!(new Response(new Uint8Array([7, 8])));
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
				{ id: 'asset:sound', message: 'Loading sound...', status: 'loading' },
			])
		);
		const target = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 2)]).toEqual([7, 8]);
		expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 2');
		expect(test.env().code).not.toContain('const ASSET_SOUND_SIZE 6');
		expect(resolveTargets).not.toHaveBeenCalled();
		completions.get('https://example.com/sample.pcm')!(new Response(new Uint8Array(6)));
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
		expect(resolveTargets).not.toHaveBeenCalled();

		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision);
		expect(resolveTargets.mock.calls.map(([, , memoryId]) => memoryId).sort()).toEqual([
			'player:buffer',
			'preview:buffer',
		]);
	});

	it('reuses destination resolutions when a URL changes and invalidates them when destinations change', async () => {
		const test = await setup();
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		const resolveTargets = vi.mocked(resolveMemoryTarget);
		resolveTargets.mockClear();
		fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([7, 8])));
		test.editConfig(code => code.map(line => line.replace('sample.pcm', 'new.pcm')));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
		const player = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 2)]).toEqual([7, 8]);
		expect(resolveTargets).not.toHaveBeenCalled();

		test.editConfig(code => code.map(line => line.replace('player:buffer', 'preview:buffer')));
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 2)]).toEqual([7, 8]);
		expect(resolveTargets.mock.calls.map(([, , memoryId]) => memoryId)).toEqual(['preview:buffer']);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('ends shared-URL download indicators before either asset has runtime memory', async () => {
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			`; @config urlAssets.sound.memory player:buffer
; @config urlAssets.preview.url https://example.com/sample.pcm
; @config urlAssets.preview.memory preview:buffer`
		);
		const test = await setup({ source, withMemory: false });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 6'));
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		test.getMemoryBytes.mockReturnValue(test.memory);
		const fullPlan = test.state.compiler.result.memoryPlan;
		test.store.set('compiler.result.memoryPlan', { ...fullPlan, modules: { player: fullPlan.modules.player } });
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const player = fullPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		test.store.set('compiler.result.memoryPlan', fullPlan);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const preview = fullPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it('loads configured bytes and contributes their size to the environment constants', async () => {
		const test = await setup();
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		const target = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
		expect(test.env().code).toContain("; 'sample.pcm'");
		expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://example.com/sample.pcm', {
			signal: expect.any(AbortSignal),
		});
	});

	it('fetches a shared URL once and emits one constant for multiple memory targets', async () => {
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			'; @config urlAssets.sound.memory player:buffer\n; @config urlAssets.sound.memories.preview preview:buffer'
		);
		const test = await setup({ source });
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		for (const name of ['player', 'preview']) {
			const target = test.state.compiler.result.memoryPlan.modules[name].memory.buffer;
			expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		}
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(test.env().code.filter(line => line === 'const ASSET_SOUND_SIZE 6')).toHaveLength(1);
	});

	it('keeps a newer load with the same ID when an older fetch completes', async () => {
		const completions: Array<(response: Response) => void> = [];
		fetchMock.mockImplementation(() => new Promise(resolve => completions.push(resolve)));
		const test = await setup();
		const oldIndicator = test.state.loadingIndicators[0];
		test.events.dispatch('loadProject', { project: parseProjectSource(SOURCE.replaceAll('sample.pcm', 'new.pcm')) });
		const newIndicator = test.state.loadingIndicators[0];
		expect(newIndicator).toMatchObject({ id: 'asset:sound', message: 'Loading sound...', status: 'loading' });
		expect(newIndicator).not.toBe(oldIndicator);
		completions[0](new Response(new Uint8Array(20)));
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([newIndicator]);
		test.store.loading.add({ id: 'asset:unrelated', message: 'Loading unrelated...' });
		completions[1](new Response(new Uint8Array(6)));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		test.disposePlugin();
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'asset:unrelated', message: 'Loading unrelated...', status: 'loading' },
		]);
	});

	it('ends indicators on fetch completion and copies destinations independently afterward', async () => {
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			`; @config urlAssets.sound.memory player:buffer
; @config urlAssets.sound.memories.preview preview:buffer
; @config urlAssets.broken.url https://example.com/missing.pcm
; @config urlAssets.broken.memory preview:buffer`
		);
		fetchMock.mockImplementation(async url => {
			if (url === 'https://example.com/missing.pcm') throw new Error('offline');
			return new Response(new Uint8Array(6).fill(7));
		});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const test = await setup({ source, withMemory: false });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		test.getMemoryBytes.mockReturnValue(test.memory);
		const fullPlan = test.state.compiler.result.memoryPlan;
		test.store.set('compiler.result.memoryPlan', { ...fullPlan, modules: { player: fullPlan.modules.player } });
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		test.store.set('compiler.result.memoryPlan', fullPlan);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const target = fullPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual(new Array(6).fill(7));
		expect(test.state.dialogStack).toEqual([]);
	});

	it('ends the download indicator before runtime memory is available and does not re-add it on recompilation', async () => {
		const test = await setup({ withMemory: false });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const indicatorsChanged = vi.fn();
		test.store.subscribe('loadingIndicators', indicatorsChanged);
		test.getMemoryBytes.mockReturnValue(test.memory);
		test.store.set('compiler.result.memoryPlan', test.state.compiler.result.memoryPlan);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		test.getMemoryBytes.mockReturnValue(undefined);
		test.store.set('compiler.result.memoryPlan', test.state.compiler.result.memoryPlan);
		expect(indicatorsChanged).not.toHaveBeenCalled();
	});

	it('loads bytes after the target memory appears and reloads without fetching after recompilation', async () => {
		const test = await setup({ compile: false });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision);
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const target = compiled.memoryPlan.modules.player.memory.buffer;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);

		const player = test.state.project.rootLevel.blocks.find(block => block.name === 'player')!;
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: player, code: [player.code[0], 'int padding 0', ...player.code.slice(1)] },
		]);
		const { compiled: recompiled, inputRevision: nextInputRevision } = await compileCurrentProject(test.state);
		const nextTarget = recompiled.memoryPlan.modules.player.memory.buffer;
		expect(nextTarget.byteAddress).not.toBe(target.byteAddress);
		const nextMemory = new Uint8Array(65536);
		test.getMemoryBytes.mockReturnValue(nextMemory);
		test.publishCompileResult(recompiled, nextInputRevision, { memoryGeneration: 2 });
		expect([...nextMemory.slice(nextTarget.byteAddress, nextTarget.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('preserves live asset memory on recompilation and history restoration with the same layout', async () => {
		const test = await setup();
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		const firstPlan = test.state.compiler.result.memoryPlan;
		const target = firstPlan.modules.player.memory.buffer;
		test.memory[target.byteAddress] = 42;
		const original = test.store.projectTransactions.capture();

		const player = test.state.project.rootLevel.blocks.find(block => block.name === 'player')!;
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: player, code: [...player.code.slice(0, -1), 'push 1', 'drop', 'moduleEnd'] },
		]);
		const edited = test.store.projectTransactions.capture();
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		expect(compiled.memoryPlan).not.toBe(firstPlan);
		expect(compiled.memoryPlan.modules.player.memory.buffer.byteAddress).toBe(target.byteAddress);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([42, 2, 3, 4, 5, 6]);

		for (const snapshot of [original, edited]) {
			test.store.projectTransactions.restore(snapshot);
			const restored = await compileCurrentProject(test.state);
			test.publishCompileResult(restored.compiled, restored.inputRevision, { memoryGeneration: 1 });
			expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([42, 2, 3, 4, 5, 6]);
		}
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('recopies all retained assets when an identical project is reopened and compiled', async () => {
		const source = SOURCE.replace(
			'noteEnd',
			'; @config urlAssets.preview.url https://example.com/preview.pcm\n; @config urlAssets.preview.memory preview:buffer\nnoteEnd'
		);
		fetchMock.mockImplementation(
			async url => new Response(new Uint8Array(String(url).includes('preview.pcm') ? [9, 8, 7] : [1, 2, 3, 4, 5, 6]))
		);
		const test = await setup({ source });
		await vi.waitFor(() => {
			expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
			expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 3');
		});
		const previous = test.state.compiler.result;
		const player = previous.memoryPlan.modules.player.memory.buffer;
		const preview = previous.memoryPlan.modules.preview.memory.buffer;
		test.memory[player.byteAddress] = 42;
		test.memory[preview.byteAddress] = 43;

		test.events.dispatch('loadProject', { project: parseProjectSource(source) });
		expect(test.state.compiler.result).toBe(previous);
		expect(test.memory[player.byteAddress]).toBe(42);
		expect(test.memory[preview.byteAddress]).toBe(43);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		expect(inputRevision).not.toBe(previous.inputRevision);
		expect(compiled.memoryPlan.modules.player.memory.buffer.byteAddress).toBe(player.byteAddress);
		expect(compiled.memoryPlan.modules.preview.memory.buffer.byteAddress).toBe(preview.byteAddress);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 3)]).toEqual([9, 8, 7]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it.each(['pending', 'completed'])(
		'waits for the replacement compilation when a %s download moves to a different target',
		async status => {
			let finish!: (response: Response) => void;
			fetchMock.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
			const test = await setup();
			const completion = new Response(new Uint8Array([7, 8]));
			if (status === 'completed') {
				finish(completion);
				await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
			}
			const previous = test.state.compiler.result;
			const player = previous.memoryPlan.modules.player.memory.buffer;
			const preview = previous.memoryPlan.modules.preview.memory.buffer;
			test.memory[player.byteAddress] = 42;
			test.memory[preview.byteAddress] = 43;

			test.events.dispatch('loadProject', {
				project: parseProjectSource(SOURCE.replace('player:buffer', 'preview:buffer')),
			});
			if (status === 'pending') finish(completion);
			await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 2'));
			expect(test.state.compiler.result).toBe(previous);
			expect(test.memory[player.byteAddress]).toBe(42);
			expect(test.memory[preview.byteAddress]).toBe(43);
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);

			const { compiled, inputRevision } = await compileCurrentProject(test.state);
			expect(compiled.memoryPlan.modules.preview.memory.buffer.byteAddress).toBe(preview.byteAddress);
			test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
			expect(test.memory[player.byteAddress]).toBe(42);
			expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 2)]).toEqual([7, 8]);
			expect(fetchMock).toHaveBeenCalledOnce();
		}
	);

	it('waits for the replacement compilation when installed after the project changes', async () => {
		const test = await setup({ source: SOURCE.replace(/^; @config urlAssets.*\n/gm, ''), installed: false });
		const previous = test.state.compiler.result;
		const target = previous.memoryPlan.modules.player.memory.buffer;
		test.memory[target.byteAddress] = 42;

		test.events.dispatch('loadProject', { project: parseProjectSource(SOURCE) });
		test.install(createUrlAssetsPlugin({ getMemoryBytes: test.getMemoryBytes }));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.compiler.result).toBe(previous);
		expect(test.memory[target.byteAddress]).toBe(42);

		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		expect(compiled.memoryPlan.modules.player.memory.buffer.byteAddress).toBe(target.byteAddress);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('recopies all retained assets when memory is added after unchanged targets', async () => {
		const source = SOURCE.replace(
			'noteEnd',
			'; @config urlAssets.preview.url https://example.com/preview.pcm\n; @config urlAssets.preview.memory preview:buffer\nnoteEnd'
		);
		fetchMock.mockImplementation(
			async url => new Response(new Uint8Array(String(url).includes('preview.pcm') ? [9, 8, 7] : [1, 2, 3, 4, 5, 6]))
		);
		const test = await setup({ source });
		await vi.waitFor(() => {
			expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
			expect(test.env().code).toContain('const ASSET_PREVIEW_SIZE 3');
		});
		const player = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		test.memory[player.byteAddress] = 42;
		test.memory[preview.byteAddress] = 43;
		const previewBlock = test.state.project.rootLevel.blocks.find(block => block.name === 'preview')!;
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: previewBlock, code: [...previewBlock.code.slice(0, -1), 'int padding', 'moduleEnd'] },
		]);

		const nextMemory = new Uint8Array(65536);
		test.getMemoryBytes.mockReturnValue(nextMemory);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		expect(compiled.memoryPlan.modules.player.memory.buffer.byteAddress).toBe(player.byteAddress);
		expect(compiled.memoryPlan.modules.preview.memory.buffer.byteAddress).toBe(preview.byteAddress);
		expect(compiled.memoryPlan.modules.preview.memory.padding.byteAddress).toBeGreaterThan(preview.byteAddress);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 2 });
		expect([...nextMemory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...nextMemory.slice(preview.byteAddress, preview.byteAddress + 3)]).toEqual([9, 8, 7]);
		expect(test.memory[player.byteAddress]).toBe(42);
		expect(test.memory[preview.byteAddress]).toBe(43);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('preserves default and runtime writes to populated destinations until the memory layout changes', async () => {
		const source = SOURCE.replace(
			'; @config urlAssets.sound.memory player:buffer',
			'; @config urlAssets.sound.memory player:buffer\n; @config urlAssets.sound.memories.preview preview:buffer'
		);
		const test = await setup({ source });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		const player = test.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		const preview = test.state.compiler.result.memoryPlan.modules.preview.memory.buffer;
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		test.memory[preview.byteAddress] = 42;

		const playerBlock = test.state.project.rootLevel.blocks.find(block => block.name === 'player')!;
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: playerBlock, code: ['module player', 'int[] buffer 4 7', 'moduleEnd'] },
		]);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		expect(compiled.memoryPlan.modules.player.memory.buffer.byteAddress).toBe(player.byteAddress);
		expect(compiled.memoryPlan.modules.player.memory.buffer.allocatedByteLength).toBe(player.allocatedByteLength);
		// Simulate the worker's default patch before it publishes the accepted result.
		new DataView(test.memory.buffer).setInt32(player.byteAddress, 7, true);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect([...test.memory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([7, 0, 0, 0, 5, 6]);
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([42, 2, 3, 4, 5, 6]);

		test.memory[player.byteAddress] = 99;
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect(test.memory[player.byteAddress]).toBe(99);
		expect(test.memory[preview.byteAddress]).toBe(42);

		const nextMemory = new Uint8Array(65536);
		test.getMemoryBytes.mockReturnValue(nextMemory);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 2 });
		expect([...nextMemory.slice(player.byteAddress, player.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...nextMemory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('reapplies an exposed destination that disappeared and returned in the same generation', async () => {
		const source = SOURCE.replace('player:buffer', 'audio:publicBuffer').replace(
			'module player\nint[] buffer 4\nmoduleEnd',
			'group audio\nexpose publicBuffer &player:buffer\nentry main\nmodule player\nint[] buffer 4\nmoduleEnd\nentryEnd\ngroupEnd'
		);
		const test = await setup({ source });
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		const target = test.state.compiler.result.memoryPlan.modules['audio/player'].memory.buffer;
		expect(test.memory[target.byteAddress]).toBe(1);
		test.memory[target.byteAddress] = 42;
		const group = test.state.project.rootLevel.blocks.find(block => block.name === 'audio')!;
		const originalCode = [...group.code];
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: originalCode.filter(line => !line.startsWith('expose publicBuffer')) },
		]);
		const removed = await compileCurrentProject(test.state);
		expect(removed.compiled.projectMemoryExposuresByGroupPath.audio).toBeUndefined();
		expect(removed.compiled.memoryPlan.modules['audio/player'].memory.buffer.byteAddress).toBe(target.byteAddress);
		test.publishCompileResult(removed.compiled, removed.inputRevision, { memoryGeneration: 1 });
		expect(test.memory[target.byteAddress]).toBe(42);

		applyCodeBlockSourceEdits(test.store, [{ codeBlock: group, code: originalCode }]);
		const restored = await compileCurrentProject(test.state);
		expect(restored.compiled.memoryPlan.modules['audio/player'].memory.buffer.byteAddress).toBe(target.byteAddress);
		test.publishCompileResult(restored.compiled, restored.inputRevision, { memoryGeneration: 1 });
		expect(test.memory[target.byteAddress]).toBe(1);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('respects the allocated byte length of aligned float64 targets', async () => {
		fetchMock.mockImplementation(async () => new Response(new Uint8Array(16).fill(7)));
		const source = SOURCE.replace('player:buffer', 'player:value').replace(
			'module player\nint[] buffer 4',
			'module player\nint prefix 1\nfloat64 value 0f64\nint next 2'
		);
		const test = await setup({ source });
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		const target = test.state.compiler.result.memoryPlan.modules.player.memory.value;
		expect([...test.memory.slice(target.byteAddress, target.byteAddress + target.allocatedByteLength)]).toEqual(
			new Array(8).fill(7)
		);
		expect(test.memory[target.byteAddress + target.allocatedByteLength]).toBe(0);
	});

	it('resolves exposed project memory aliases', async () => {
		const source = SOURCE.replace('player:buffer', 'audio:publicBuffer').replace(
			'module player\nint[] buffer 4\nmoduleEnd',
			'group audio\nexpose publicBuffer &player:buffer\nentry main\nmodule player\nint[] buffer 4\nmoduleEnd\nentryEnd\ngroupEnd'
		);
		const test = await setup({ source });
		await vi.waitFor(() =>
			expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([])
		);
		const target = test.state.compiler.result.memoryPlan.modules['audio/player'].memory.buffer;
		expect(test.memory[target.byteAddress]).toBe(1);
	});

	it('recopies all assets when a configured alias redirects in reused memory without overwriting its old target', async () => {
		const source = SOURCE.replace('player:buffer', 'audio:publicBuffer')
			.replace(
				'noteEnd',
				'; @config urlAssets.stable.url https://example.com/stable.pcm\n; @config urlAssets.stable.memory stable:buffer\nnoteEnd'
			)
			.replace('module player', 'group audio\nexpose publicBuffer &player:buffer\nentry main\nmodule player')
			.replace(
				'moduleEnd\nentryEnd',
				'moduleEnd\nentryEnd\ngroupEnd\nmodule stable\nint[] buffer 4\nmoduleEnd\nentryEnd'
			);
		const test = await setup({ source });
		await vi.waitFor(() => {
			expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
			expect(test.env().code).toContain('const ASSET_STABLE_SIZE 6');
		});
		const { modules } = test.state.compiler.result.memoryPlan;
		const player = modules['audio/player'].memory.buffer;
		const preview = modules['audio/preview'].memory.buffer;
		const stable = modules.stable.memory.buffer;
		expect(test.memory[player.byteAddress]).toBe(1);
		expect(test.memory[stable.byteAddress]).toBe(1);
		test.memory[player.byteAddress] = 42;
		test.memory[preview.byteAddress] = 99;
		test.memory[stable.byteAddress] = 77;

		const group = test.state.project.rootLevel.blocks.find(block => block.name === 'audio')!;
		applyCodeBlockSourceEdits(test.store, [
			{ codeBlock: group, code: group.code.map(line => line.replace('&player:buffer', '&preview:buffer')) },
		]);
		const { compiled, inputRevision } = await compileCurrentProject(test.state);
		test.publishCompileResult(compiled, inputRevision, { memoryGeneration: 1 });
		expect(test.memory[player.byteAddress]).toBe(42);
		expect([...test.memory.slice(preview.byteAddress, preview.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...test.memory.slice(stable.byteAddress, stable.byteAddress + 6)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it('ignores stale fetches after a project change', async () => {
		let finishOldFetch!: (response: Response) => void;
		fetchMock.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finishOldFetch = resolve;
				})
		);
		const test = await setup();
		test.events.dispatch('loadProject', { project: parseProjectSource(SOURCE.replaceAll('sample.pcm', 'new.pcm')) });
		await vi.waitFor(() => expect(test.env().code).toContain("; 'new.pcm'"));
		finishOldFetch(new Response(new Uint8Array(20)));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6');
		expect(test.env().code).not.toContain("; 'sample.pcm'");
	});

	it('does not refetch when unrelated config changes while a fetch is pending', async () => {
		let finish!: (response: Response) => void;
		fetchMock.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finish = resolve;
				})
		);
		const test = await setup();
		test.store.set('editorConfig.testSetting', 'sample');
		finish(new Response(new Uint8Array([9])));
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 1'));
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it('removes its constants and retains completed results when asset config is removed', async () => {
		const test = await setup();
		await vi.waitFor(() => expect(test.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		test.events.dispatch('loadProject', {
			project: parseProjectSource(SOURCE.replace(/^; @config urlAssets.*\n/gm, '')),
		});
		await vi.waitFor(() => expect(test.env().code).not.toContain('const ASSET_SOUND_SIZE 6'));
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
	});

	it('logs failed fetches and marks its indicator failed', async () => {
		fetchMock.mockRejectedValue(new Error('offline'));
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		const test = await setup();
		await vi.waitFor(() => expect(report).toHaveBeenCalled());
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		expect(test.state.loadingIndicators).toMatchObject([
			{ id: 'asset:sound', status: 'failed', finishedAt: expect.any(Number) },
		]);
		expect(test.env().code.some(line => line.startsWith('const ASSET_'))).toBe(false);
	});

	it('validates URL asset config through its contributed schema', async () => {
		const test = await setup({ source: SOURCE.replace('player:buffer', 'invalid-memory') });
		expect(test.state.codeErrors['runtime-directives'].length).toBeGreaterThan(0);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('does not activate when omitted', async () => {
		const test = await setup({ installed: false });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(test.state.envConstantContributions).toEqual({});
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
	});

	it('unsubscribes, removes contributions and ignores fetches completing after disposal', async () => {
		let finish!: (response: Response) => void;
		fetchMock.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finish = resolve;
				})
		);
		const test = await setup({ source: SOURCE.replace('noteEnd', '; @config export.fileName sample\nnoteEnd') });
		expect(test.state.loadingIndicators).toHaveLength(1);
		test.disposePlugin();
		expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
		finish(new Response(new Uint8Array(10)));
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(test.state.loadingIndicators).toMatchObject([{ id: 'asset:sound', status: 'cancelled' }]);
		expect(test.state.envConstantContributions).toEqual({});
		expect(test.state.editorConfig).toEqual({ export: { fileName: 'sample' } });
		expect(test.state.editorConfigByGroupPath).toEqual({});
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		test.store.set('compiler.result.memoryPlan', test.state.compiler.result.memoryPlan);
		expect(test.memory.every(value => value === 0)).toBe(true);
	});

	it('keeps editor installations independent', async () => {
		const first = await setup();
		let finishSecond!: (response: Response) => void;
		fetchMock.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finishSecond = resolve;
				})
		);
		const second = await setup({ withMemory: false });
		expect(first.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		expect(second.state.loadingIndicators).toHaveLength(1);
		first.disposePlugin();
		expect(second.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'asset:sound', message: 'Loading sound...', status: 'loading' },
		]);
		finishSecond(new Response(new Uint8Array(6)));
		await vi.waitFor(() => expect(second.env().code).toContain('const ASSET_SOUND_SIZE 6'));
		expect(second.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		expect(second.state.envConstantContributions.urlAssets?.['']).toContain('const ASSET_SOUND_SIZE 6');
		second.getMemoryBytes.mockReturnValue(second.memory);
		second.store.set('compiler.result.memoryPlan', second.state.compiler.result.memoryPlan);
		expect(second.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
	});
});
