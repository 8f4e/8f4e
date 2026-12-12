import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { mountDefaultEditor } from '@8f4e/editor-default';
import { binConfigPlugin } from '@8f4e/editor-plugin-bin-config';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { createHexEditorPlugin } from '@8f4e/editor-plugin-hex-editor';
import { createKeyboardEditingPlugin } from '@8f4e/editor-plugin-keyboard-editing';
import { createMouseInputPlugin } from '@8f4e/editor-plugin-mouse-input';
import { EMPTY_DEFAULT_PROJECT, setSourceCaret } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';

test('edits embedded bytes and scrolls the hex editor at the edge of a wider block', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 480;
	canvas.height = 256;
	canvas.style.outline = 'none';
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const encoded = btoa('Hello!\x00\xFF Embedded binary data in 8f4e. Scroll to see more.');
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: {
			...EMPTY_DEFAULT_PROJECT,
			notes: [
				{
					id: 0,
					code: [
						'note example',
						'; @pos 4 8',
						'; @mode edit',
						`; @config bin.kick ${encoded}`,
						'; @hex bin.kick',
						'; Scroll to inspect the end of the sample.',
						'noteEnd',
					],
				},
			],
		},
		plugins: [
			configDirectivePlugin,
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
			createKeyboardEditingPlugin({ inputTarget: canvas }),
			createMouseInputPlugin({ inputTarget: canvas }),
			binConfigPlugin,
			createHexEditorPlugin(),
			{
				id: 'test-context',
				setup: services => {
					context = services;
					return () => {};
				},
			},
		],
	});
	try {
		editor.pauseRendering();
		const { store } = context;
		const state = editor.state;
		await expect.poll(() => state.loadingIndicators.find(item => item.id === 'text-editing')?.status).toBe('done');
		store.set('viewport.x', 0);
		store.set('viewport.y', 7 * state.viewport.hGrid);
		const block = state.project.activeLevel.blocks.find(block => block.name === 'example')!;
		store.set('project.activeLevel.selectedBlock', block);
		setSourceCaret(store, 4, 0);
		canvas.focus();
		await userEvent.keyboard('{ArrowDown}{ArrowRight}41');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: block.gaps[0].focusTarget });
		expect(block.code).toContain('; @config bin.kick [long:0]');
		const bytes = () => atob(block.parsedDirectives.find(directive => directive.name === 'config')!.args[1]);
		expect(bytes()).toMatch(/^HAllo!/);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('embedded-binary-asset');

		const { viewport } = state;
		const [gap] = block.gaps;
		const scrollbarX = block.x - viewport.x + block.width - viewport.vGrid;
		const bottom = block.y - viewport.y + (gap.startGridRow + gap.heightInRows) * viewport.hGrid;
		await userEvent.click(canvas, {
			position: { x: scrollbarX, y: bottom - viewport.hGrid / 2 },
		});
		await userEvent.keyboard('42');
		expect(bytes().charCodeAt(6)).toBe(0x42);
		await userEvent.click(canvas, {
			position: { x: scrollbarX, y: bottom - viewport.hGrid - 1 },
		});
		await userEvent.keyboard('43');
		expect(bytes().charCodeAt(31)).toBe(0x43);
		await userEvent.keyboard('{Escape}');
		expect(block.focus.kind).toBe('source');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});

test('views and edits a compiled buffer through the default editor', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 480;
	canvas.height = 192;
	canvas.style.outline = 'none';
	document.body.append(canvas);
	const message = 'Hello from live memory.';
	const bytes = Array.from(message, character => character.charCodeAt(0));
	const source = `8f4e/v1
note memory
; @pos 50 50
; @mode edit
; @hex &player:buffer 8 4
noteEnd
entry main
module player
; @pos 150 100
int8u[] buffer ${bytes.length} ${bytes.join(' ')}
moduleEnd
entryEnd`;
	const editor = await mountDefaultEditor(canvas, {
		initialProjectUrl: `data:text/plain,${encodeURIComponent(source)}`,
		storage: { getItem: () => null, setItem: () => {} } as unknown as Storage,
		includeKeyboardModeSwitching: false,
		featureFlags: { canvasOverlays: false },
	});
	try {
		editor.pauseRendering();
		const { state } = editor;
		const block = state.project.activeLevel.blocks.find(block => block.name === 'memory')!;
		await expect.poll(() => block.gaps).toHaveLength(1);
		for (const id of ['text-editing', 'plugin:mouse-input'])
			await expect.poll(() => state.loadingIndicators.find(item => item.id === id)?.status).toBe('done');

		const { hGrid, vGrid } = state.viewport;
		state.viewport.x = block.x - 4 * vGrid;
		state.viewport.y = block.y - 2 * hGrid;
		const [gap] = block.gaps;
		const byteAddress = state.compiler.result.memoryPlan.modules.player.memory.buffer.byteAddress;
		const liveBytes = editor.getMemoryViews().uint8;
		const revision = editor.editing.getRevision();
		expect(liveBytes[byteAddress]).toBe(0x48);
		await userEvent.click(canvas, {
			position: {
				x: block.x - state.viewport.x + (block.lineNumberColumnWidth + 2) * vGrid + 1,
				y: block.y - state.viewport.y + gap.startGridRow * hGrid + 1,
			},
		});
		await userEvent.keyboard('68');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: gap.focusTarget });
		expect(liveBytes[byteAddress]).toBe(0x68);
		expect(editor.editing.getRevision()).toBe(revision);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('live-buffer');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
