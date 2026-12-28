import { getEditorBlockId } from '@8f4e/editor-core';
import { mountGalleryEditor } from '@8f4e/editor-gallery';
import { createAsciiCanvasRenderer, readAsciiViewport } from '@8f4e/web-ui-testing';
import { afterEach, expect, test, vi } from 'vitest';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.restoreAllMocks();
});

async function setup(
	source: string,
	assets: Record<string, () => Promise<Response>> = {},
	createRenderer?: typeof createAsciiCanvasRenderer
) {
	const projectUrl = '/lazy-plugins-project.8f4e';
	const fetch = globalThis.fetch.bind(globalThis);
	vi.spyOn(globalThis, 'fetch').mockImplementation((input, options) => {
		if (input === projectUrl) return Promise.resolve(new Response(source));
		const asset = assets[String(input)];
		return asset ? asset() : fetch(input, options);
	});
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 512;
	canvas.style.width = '768px';
	canvas.style.height = '512px';
	document.body.append(canvas);
	cleanups.push(() => canvas.remove());
	const editor = await mountGalleryEditor(canvas, {
		initialProjectUrl: projectUrl,
		renderer: createRenderer?.(canvas),
	});
	cleanups.push(() => editor.dispose());
	await vi.waitFor(() => expect(editor.state.viewport.width).toBe(768));
	await vi.dynamicImportSettled();
	return { canvas, editor };
}

test.each([false, true])(
	'gallery editor loads keyboard-to-memory with initial configuration=%s',
	async initialConfig => {
		const { canvas, editor } = await setup(
			`8f4e/v1
note settings ; @mode edit
; @config recompileDebounceDelay 10
${initialConfig ? '; @config keyboard.keyCodeMemory keys:code\n; @config keyboard.keyPressedMemory keys:pressed' : ''}
noteEnd
entry main
module keys
int code
int pressed
moduleEnd
entryEnd`
		);
		await vi.waitFor(() => expect(editor.getCompilerDiagnostics()?.status).toBe('ready'), { timeout: 10000 });
		if (!initialConfig) {
			expect(editor.state.loadingIndicators).not.toContainEqual(
				expect.objectContaining({ id: 'plugin:keyboard-memory' })
			);
			const config = editor.state.project.rootLevel.blocks.find(block => block.name === 'settings')!;
			editor.editing.applyEdits({
				expectedRevision: editor.editing.getRevision(),
				edits: [
					{
						type: 'update',
						blockId: getEditorBlockId(config),
						code: [
							...config.code.slice(0, -1),
							'; @config keyboard.keyCodeMemory keys:code',
							'; @config keyboard.keyPressedMemory keys:pressed',
							'noteEnd',
						],
					},
				],
			});
		}
		await vi.waitFor(() =>
			expect(editor.state.editorConfig.keyboard).toEqual({
				keyCodeMemory: 'keys:code',
				keyPressedMemory: 'keys:pressed',
			})
		);
		expect(editor.state.codeErrors['runtime-directives']).toEqual([]);
		await vi.waitFor(() => expect(editor.getCompilerDiagnostics()?.status).toBe('ready'));
		const memory = editor.getMemoryViews().int32;
		const targets = editor.state.compiler.result.memoryPlan.modules.keys.memory;
		canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA' }));
		expect(memory[targets.code.allocationUnitAddress]).toBe(4);
		expect(memory[targets.pressed.allocationUnitAddress]).toBe(1);
		canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA' }));
		expect(memory[targets.pressed.allocationUnitAddress]).toBe(0);
		editor.dispose();
		canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }));
		expect(memory[targets.code.allocationUnitAddress]).toBe(4);
		expect(memory[targets.pressed.allocationUnitAddress]).toBe(0);
	}
);

test('loads watch and stack with their aliases after entering a group', async () => {
	const { canvas, editor } = await setup(
		`8f4e/v1
note settings
; @config recompileDebounceDelay 10
noteEnd
entry main
group nested
entry main
module values
; @pos 4 3
int first 7 ; @watch
int second 9 ; @w
push 3 ; @stack
push 4 ; @s
add
drop
moduleEnd
entryEnd
groupEnd
entryEnd`,
		{},
		createAsciiCanvasRenderer
	);
	await vi.waitFor(() => expect(editor.getCompilerDiagnostics()?.status).toBe('ready'), { timeout: 10000 });
	vi.spyOn(performance, 'now').mockReturnValue(0);
	const group = editor.state.project.activeLevel.blocks.find(block => block.name === 'nested')!;
	editor.navigation.openGroup(getEditorBlockId(group));
	await vi.dynamicImportSettled();
	editor.pauseRendering();
	// Keep startup indicators out of this watch/stack snapshot without mutating their state.
	await expect
		.poll(
			() =>
				editor.state.loadingIndicators.every(
					indicator =>
						indicator.finishedAt !== null &&
						Date.now() - indicator.finishedAt >
							(indicator.status === 'done' ? 3000 : 5000) + 25 * editor.state.loadingIndicators.length
				),
			{ timeout: 10000 }
		)
		.toBe(true);
	editor.renderFrame();
	await expect(readAsciiViewport(canvas)).toMatchFileSnapshot(
		'./__snapshots__/lazy-watch-stack-after-group-navigation.viewport.snap'
	);
	expect(editor.state.codeErrors.compiler).toEqual([]);
	expect(editor.state.codeErrors['runtime-directives']).toEqual([]);
});

test.each([false, true])(
	'recompiles with URL asset size constants after a lazy fetch completes (nested=%s)',
	async nested => {
		const assetUrl = `https://example.com/lazy-sized-${nested ? 'group' : 'root'}.pcm`;
		const config = `; @config loadUrl.baseUrl https://example.com
; @loadUrl bin.sound ${new URL(assetUrl).pathname.slice(1)}
; @size bin.sound ASSET_SOUND_SIZE
; @bind bin.sound &player:buffer
; @hex bin.sound`;
		const moduleId = nested ? 'sampler/player' : 'player';
		const label = nested ? 'sampler/bin.sound' : 'bin.sound';
		let finish!: (response: Response) => void;
		const pending = new Promise<Response>(resolve => {
			finish = resolve;
		});
		const fetchAsset = vi.fn(() => pending);
		const { editor } = await setup(
			`8f4e/v1
note settings
; @config recompileDebounceDelay 10
${nested ? '' : config}
noteEnd
entry main
${nested ? `group sampler\n${config}\nentry main` : ''}
module player
use env
int8[] buffer ASSET_SOUND_SIZE
moduleEnd
${nested ? 'entryEnd\ngroupEnd' : ''}
entryEnd`,
			{ [assetUrl]: fetchAsset }
		);
		await vi.waitFor(() => expect(fetchAsset).toHaveBeenCalledOnce());
		await vi.waitFor(
			() => expect(editor.state.compiler.result.memoryPlan.modules[moduleId]?.memory.buffer.numberOfElements).toBe(0),
			{ timeout: 10000 }
		);
		expect(editor.state.codeErrors.compiler).toEqual([]);
		expect(editor.state.codeErrors['config-size']).toEqual([]);
		expect(editor.state.codeErrors['config-to-memory-binder']).toEqual([]);
		expect(editor.state.loadingIndicators).toContainEqual(
			expect.objectContaining({ id: `load:${assetUrl}`, message: `Loading ${label}...`, status: 'loading' })
		);
		finish(new Response(new Uint8Array([1, 2, 3, 4, 5, 6])));
		await vi.waitFor(
			() => expect(editor.state.compiler.result.memoryPlan.modules[moduleId]?.memory.buffer.numberOfElements).toBe(6),
			{ timeout: 10000 }
		);
		await vi.waitFor(() => expect(editor.getCompilerDiagnostics()?.status).toBe('ready'));
		const memory = editor.state.compiler.result.memoryPlan.modules[moduleId].memory.buffer;
		expect([...editor.getMemoryViews().uint8.slice(memory.byteAddress, memory.byteAddress + 6)]).toEqual([
			1, 2, 3, 4, 5, 6,
		]);
		const groupPath = nested ? 'sampler' : '';
		expect(editor.state.editorConfigSources.byGroupPath[groupPath]?.['bin.sound']).toMatchObject({
			providerId: 'url-loader',
			writable: false,
			value: Uint8Array.of(1, 2, 3, 4, 5, 6),
		});
		if (!nested) {
			const settings = editor.state.project.rootLevel.blocks.find(block => block.name === 'settings')!;
			await vi.waitFor(() => expect(settings.gaps.map(gap => gap.heightInRows)).toContain(8));
			expect(editor.state.codeErrors['hex-editor']).toEqual([]);
		}
		expect(editor.state.codeErrors['runtime-directives']).toEqual([]);
		expect(editor.state.codeErrors.compiler).toEqual([]);
		expect(editor.state.loadingIndicators).toContainEqual(
			expect.objectContaining({ id: `load:${assetUrl}`, status: 'done' })
		);
		expect(editor.state.project.activeLevel).toBe(editor.state.project.rootLevel);
		if (nested) {
			expect(editor.state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).not.toContain(
				'const ASSET_SOUND_SIZE 6'
			);
		}
		expect(editor.state.dialogStack).toEqual([]);
	}
);

test('automatically activates assets added after compilation and reloads them into grown memory', async () => {
	const assetUrl = 'https://example.com/lazy-existing-memory.pcm';
	const fetchAsset = vi.fn(async () => new Response(new Uint8Array([9, 8, 7, 6])));
	const { editor } = await setup(
		`8f4e/v1
note settings ; @mode edit
; @config recompileDebounceDelay 10
noteEnd
entry main
module player
int[] buffer 4
moduleEnd
entryEnd`,
		{ [assetUrl]: fetchAsset }
	);
	await vi.waitFor(() => expect(editor.state.compiler.result.memoryPlan.modules.player).toBeDefined(), {
		timeout: 10000,
	});
	await vi.waitFor(() => expect(editor.getCompilerDiagnostics()?.status).toBe('ready'));
	expect(fetchAsset).not.toHaveBeenCalled();
	const config = editor.state.project.activeLevel.blocks.find(block => block.blockType === 'note')!;
	editor.editing.applyEdits({
		expectedRevision: editor.editing.getRevision(),
		edits: [
			{
				type: 'update',
				blockId: getEditorBlockId(config),
				code: [
					...config.code.slice(0, -1),
					`; @loadUrl bin.sound ${assetUrl}`,
					'; @bind bin.sound &player:buffer',
					'noteEnd',
				],
			},
		],
	});
	const read = () => {
		const memory = editor.state.compiler.result.memoryPlan.modules.player.memory.buffer;
		return [...editor.getMemoryViews().uint8.slice(memory.byteAddress, memory.byteAddress + 4)];
	};
	await vi.waitFor(() => expect(read()).toEqual([9, 8, 7, 6]));
	const buffer = editor.getMemoryViews().uint8.buffer;
	editor.editing.applyEdits({
		expectedRevision: editor.editing.getRevision(),
		edits: [{ type: 'insert', code: ['module larger', 'int[] padding 40000', 'moduleEnd'], entry: 'main' }],
	});
	await vi.waitFor(() => expect(editor.getMemoryViews().uint8.buffer).not.toBe(buffer), { timeout: 10000 });
	await vi.waitFor(() => expect(read()).toEqual([9, 8, 7, 6]));
	expect(fetchAsset).toHaveBeenCalledOnce();
});

test('automatically activates MIDI added after compilation and releases its input listener', async () => {
	const input = Object.assign(new EventTarget(), { id: 'keys', name: 'Keys', state: 'connected' });
	const access = Object.assign(new EventTarget(), {
		inputs: new Map([['keys', input]]),
		outputs: new Map(),
	}) as unknown as MIDIAccess;
	const requestAccess = vi.spyOn(navigator, 'requestMIDIAccess').mockResolvedValue(access);
	const { editor } = await setup(`8f4e/v1
note settings ; @mode edit
; @config recompileDebounceDelay 10
noteEnd
entry main
module received
int status
moduleEnd
entryEnd
function onMidi
#export onMidi
#impure
param int status
int& statusOut &received:status
push status
store statusOut
functionEnd`);
	await vi.waitFor(() => expect(editor.state.compiler.result.memoryPlan.modules.received).toBeDefined(), {
		timeout: 10000,
	});
	expect(requestAccess).not.toHaveBeenCalled();
	const config = editor.state.project.activeLevel.blocks.find(block => block.blockType === 'note')!;
	editor.editing.applyEdits({
		expectedRevision: editor.editing.getRevision(),
		edits: [
			{
				type: 'update',
				blockId: getEditorBlockId(config),
				code: [
					...config.code.slice(0, -1),
					'; @config midi.inputs.keys.port 0',
					'; @config midi.inputs.keys.callback onMidi',
					'noteEnd',
				],
			},
		],
	});
	const send = (status: number) => {
		const event = new Event('midimessage');
		Object.defineProperty(event, 'data', { value: new Uint8Array([status, 64, 127]) });
		input.dispatchEvent(event);
	};
	await vi.waitFor(
		() => {
			send(0x90);
			const address = editor.state.compiler.result.memoryPlan.modules.received.memory.status.allocationUnitAddress;
			expect(editor.getMemoryViews().int32[address]).toBe(0x90);
		},
		{ timeout: 10000 }
	);
	expect(requestAccess).toHaveBeenCalledOnce();
	expect(editor.state.info.midi).toEqual({ '0': 'Keys (in)' });
	expect(editor.state.codeErrors['runtime-directives']).toEqual([]);
	const memory = editor.getMemoryViews().int32;
	const address = editor.state.compiler.result.memoryPlan.modules.received.memory.status.allocationUnitAddress;
	editor.dispose();
	send(0x80);
	expect(memory[address]).toBe(0x90);
});
