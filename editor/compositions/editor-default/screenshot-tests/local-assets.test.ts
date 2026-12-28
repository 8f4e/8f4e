import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type Editor, type EditorPluginContext } from '@8f4e/editor-core';
import { binConfigPlugin } from '@8f4e/editor-plugin-bin-config';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { configSizePlugin } from '@8f4e/editor-plugin-config-size';
import { createConfigToMemoryBinderPlugin } from '@8f4e/editor-plugin-config-to-memory-binder';
import { createLocalFileLoaderPlugin } from '@8f4e/editor-plugin-local-file-loader';
import { createMouseInputPlugin } from '@8f4e/editor-plugin-mouse-input';
import { createProjectUrlLoaderPlugin } from '@8f4e/editor-plugin-project-url-loader';
import { createSessionPersistencePlugin } from '@8f4e/editor-plugin-session-persistence';
import { urlLoaderPlugin } from '@8f4e/editor-plugin-url-loader';
import { resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

test('restores a direct local file only for the session that connected it', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 384;
	document.body.appendChild(canvas);
	const storageKey = crypto.randomUUID();
	const storage = await navigator.storage.getDirectory();
	const folder = await storage.getDirectoryHandle(storageKey, { create: true });
	const source = `8f4e/v1
note config
; @pos 4 10
; @loadLocal bin.kick drums/100%25%20kick
noteEnd`;
	const picker = vi.fn(async () => folder);
	vi.stubGlobal('showDirectoryPicker', picker);
	let editor: Editor | undefined;
	const open = async (initialProjectUrl?: string) => {
		editor?.dispose();
		const session = createSessionPersistencePlugin({
			storage: sessionStorage,
			storageKey,
			restoreOnStartup: !initialProjectUrl,
		});
		editor = await initEditor(canvas, {
			renderer: new Engine(canvas),
			plugins: [
				codeBlockBackgroundPlugin,
				codeRenderingPlugin,
				createMouseInputPlugin({ inputTarget: canvas }),
				configDirectivePlugin,
				binConfigPlugin,
				createProjectUrlLoaderPlugin({ initialProjectUrl, fetch: async () => new Response(source) }),
				session,
				createLocalFileLoaderPlugin({ getProjectId: session.getProjectId }),
			],
		});
		return editor.state;
	};
	try {
		const sample = await folder.getFileHandle('100% kick', { create: true });
		const writer = await sample.createWritable();
		await writer.write(Uint8Array.of(7, 8));
		await writer.close();
		const url = 'https://example.com/album.8f4e';
		const state = await open(url);
		const block = state.project.activeLevel.blocks.find(block => block.name === 'config')!;
		const { hGrid, vGrid } = state.viewport;
		await expect.poll(() => block.gaps.length).toBe(1);
		await userEvent.click(canvas, {
			position: {
				x: block.x - state.viewport.x + 8 * vGrid,
				y: block.y - state.viewport.y + (block.gaps[0].startGridRow + 0.5) * hGrid,
			},
		});
		await expect.poll(() => resolveConfigValue(state, '', 'bin.kick')).toEqual(Uint8Array.of(7, 8));
		const restored = await open();
		await expect.poll(() => resolveConfigValue(restored, '', 'bin.kick')).toEqual(Uint8Array.of(7, 8));
		for (const initialProjectUrl of [url, undefined]) {
			const fresh = await open(initialProjectUrl);
			const note = fresh.project.activeLevel.blocks.find(block => block.name === 'config')!;
			await expect.poll(() => note.gaps.length).toBe(1);
			expect(resolveConfigValue(fresh, '', 'bin.kick')).toBeUndefined();
		}
		expect(picker).toHaveBeenCalledOnce();
	} finally {
		editor?.dispose();
		canvas.remove();
		vi.unstubAllGlobals();
		sessionStorage.removeItem(storageKey);
		await storage.removeEntry(storageKey, { recursive: true });
	}
});

test('browses a linked folder and binds local and remote samples in one project', async () => {
	const project = parseProjectSource(`8f4e/v1
constants env
; @pos 80 2
constantsEnd
note config
; @pos 4 10
; @mode edit
; @loadUrl bin.snare https://example.com/snare.pcm
; @loadLocal bin.kick drums/ browse
; @size bin.snare SNARE_SIZE
; @size bin.kick KICK_SIZE
; @bind bin.snare &player:snare
; @bind bin.kick &player:kick
noteEnd
entry main
module player
; @pos 80 14
int[] snare 4
int[] kick 4
moduleEnd
entryEnd`);
	const projectId = crypto.randomUUID();
	const storage = await navigator.storage.getDirectory();
	const canvas = document.createElement('canvas');
	canvas.width = 640;
	canvas.height = 384;
	canvas.style.outline = 'none';
	document.body.appendChild(canvas);
	let editor: Editor | undefined;
	try {
		const folder = await storage.getDirectoryHandle(projectId, { create: true });
		await folder.getFileHandle('index.uri', { create: true });
		const kicks = await folder.getDirectoryHandle('kicks', { create: true });
		await kicks.getDirectoryHandle('extra', { create: true });
		const sample = await kicks.getFileHandle('Kick 01.pcm', { create: true });
		const writer = await sample.createWritable();
		await writer.write(Uint8Array.of(3, 4, 5));
		await writer.close();

		const showDirectoryPicker = vi.fn(async () => folder);
		const fetch = vi.fn(async (_url: string) => new Response(Uint8Array.of(1, 2)));
		vi.stubGlobal('showDirectoryPicker', showDirectoryPicker);
		vi.stubGlobal('fetch', fetch);
		vi.stubGlobal('caches', undefined);
		const memory = new Uint8Array(65536);
		let store!: EditorPluginContext['store'];
		const binder = createConfigToMemoryBinderPlugin({ getMemoryBytes: () => memory });
		editor = await initEditor(canvas, {
			renderer: new Engine(canvas),
			initialProject: project,
			plugins: [
				codeBlockBackgroundPlugin,
				codeRenderingPlugin,
				createMouseInputPlugin({ inputTarget: canvas }),
				configDirectivePlugin,
				binConfigPlugin,
				urlLoaderPlugin,
				createLocalFileLoaderPlugin({ getProjectId: () => projectId }),
				configSizePlugin,
				{
					...binder,
					setup: context => {
						store = context.store;
						return binder.setup(context);
					},
				},
			],
		});
		editor.pauseRendering();
		const { state } = editor;
		const block = state.project.activeLevel.blocks.find(block => block.name === 'config')!;
		const { hGrid, vGrid } = state.viewport;
		state.viewport.x = block.x - 4 * vGrid;
		state.viewport.y = block.y - 2 * hGrid;
		const clickRow = (row: number) =>
			userEvent.click(canvas, {
				position: {
					x: block.x - state.viewport.x + 8 * vGrid,
					y: block.y - state.viewport.y + (block.gaps[0].startGridRow + row + 0.5) * hGrid,
				},
			});
		const waitForRows = (rows: number) => expect.poll(() => block.gaps[0]?.heightInRows).toBe(rows);
		await expect.poll(() => resolveConfigValue(state, '', 'bin.snare')).toEqual(Uint8Array.of(1, 2));
		await waitForRows(1);
		const revision = state.projectChange;
		await clickRow(0);
		await waitForRows(3);
		expect(showDirectoryPicker).toHaveBeenCalledWith({ mode: 'read' });
		await clickRow(1);
		await waitForRows(4);
		await clickRow(1);
		await waitForRows(3);
		await clickRow(1);
		await waitForRows(4);
		expect(state.projectChange).toBe(revision);
		await clickRow(3);
		await expect.poll(() => resolveConfigValue(state, '', 'bin.kick')).toEqual(Uint8Array.of(3, 4, 5));
		expect(fetch).toHaveBeenCalledOnce();
		expect(fetch.mock.calls[0][0]).toBe('https://example.com/snare.pcm');
		const source = serializeToProject(state);
		expect(source.notes.find(note => note.code[0] === 'note config')?.code).toContain(
			'; @loadLocal bin.kick drums/kicks/Kick%2001.pcm browse'
		);
		expect(state.project.rootLevel.blocks.find(block => block.name === 'env')?.code).toEqual(
			expect.arrayContaining(['const SNARE_SIZE 2', 'const KICK_SIZE 3'])
		);
		const compiled = await compileProject(source);
		store.set('compiler.result', {
			...compiled,
			inputRevision: state.compilerInputRevision,
			memoryGeneration: 1,
		});
		const { kick, snare } = compiled.memoryPlan.modules.player.memory;
		expect(memory.slice(kick.byteAddress, kick.byteAddress + 3)).toEqual(Uint8Array.of(3, 4, 5));
		expect(memory.slice(snare.byteAddress, snare.byteAddress + 2)).toEqual(Uint8Array.of(1, 2));
		await waitForRows(4);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('local-directory-picker');
	} finally {
		editor?.dispose();
		canvas.remove();
		vi.unstubAllGlobals();
		await storage.removeEntry(projectId, { recursive: true });
	}
});
