import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { mountDefaultEditor } from '@8f4e/editor-default';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { connectorsPlugin } from '@8f4e/editor-plugin-connectors';
import { dottedBackgroundPlugin } from '@8f4e/editor-plugin-dotted-background';
import { entryOutlinesPlugin } from '@8f4e/editor-plugin-entry-outlines';
import { createLooseWiresPlugin } from '@8f4e/editor-plugin-loose-wires';
import { Engine } from 'glugglugglug';
import { expect, test, vi } from 'vitest';

const source = `8f4e/v1
signature tick
; @pos 3 9
signatureEnd
signature transform
; @pos 3 30
param float value
signatureEnd float
function double
; @pos 60 2
param float value
push value
mul 2.0
functionEnd float
entry main
group counter
; @pos 60 16
expose tick entry advance
entry advance
module value
int count
push count
add 1
store &count
moduleEnd
entryEnd
groupEnd
module scheduler
; @pos 3 16
fn& tick advance counter:tick
fn& transform shape double
call advance
call shape 0.5
drop
moduleEnd
entryEnd`;

const localEntrySource = `8f4e/v1
signature tick
; @pos 25 8
signatureEnd
entry main
module scheduler
; @pos 65 15
fn& tick advance localTick
call advance
moduleEnd
entryEnd
entry localTick
module counter
; @pos 32 30
int count
push count
add 1
store &count
moduleEnd
entryEnd`;

const cases = [
	{
		targets: 'functions and exposed group entries',
		projectSource: source,
		screenshot: 'callable-bindings',
		loosePlugins: [],
	},
	{
		targets: 'local entry titles',
		projectSource: localEntrySource,
		screenshot: 'local-entry-binding',
		loosePlugins: [dottedBackgroundPlugin, entryOutlinesPlugin],
	},
];

test.each(cases)('draws loose callable wires to $targets', async ({ projectSource, screenshot, loosePlugins }) => {
	const project = parseProjectSource(projectSource);
	const compiled = await compileProject(project);
	const canvas = document.createElement('canvas');
	canvas.width = 1000;
	canvas.height = 600;
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: project,
		plugins: [
			...loosePlugins,
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
			connectorsPlugin,
			createLooseWiresPlugin(),
			{
				id: 'capture-context',
				setup: services => {
					context = services;
					return () => {};
				},
			},
		],
	});
	editor.pauseRendering();
	try {
		context.store.set('compiler.result', {
			...compiled,
			inputRevision: editor.state.compilerInputRevision,
			memoryGeneration: 1,
		});
		context.store.set('viewport.x', 0);
		context.store.set('viewport.y', 0);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot(`loose-${screenshot}`);
	} finally {
		editor.dispose();
		canvas.remove();
	}
});

test.each(cases)('draws callable wires to $targets', async ({ projectSource, screenshot }) => {
	const canvas = document.createElement('canvas');
	canvas.width = 1000;
	canvas.height = 600;
	document.body.append(canvas);
	const editor = await mountDefaultEditor(canvas, {
		initialProjectUrl: `data:text/plain,${encodeURIComponent(projectSource)}`,
		storage: { getItem: () => null, setItem: () => {} } as unknown as Storage,
	});
	try {
		await vi.dynamicImportSettled();
		for (const id of ['connectors', 's-curve-wires', 'coordinate-grid', 'entry-outlines', 'keyboard-mode-switching']) {
			await expect
				.poll(() => editor.state.loadingIndicators.find(item => item.id === `plugin:${id}`)?.status)
				.toBe('done');
		}
		await expect.poll(() => editor.getCompilerDiagnostics()?.status, { timeout: 10000 }).toBe('ready');
		editor.pauseRendering();
		editor.state.loadingIndicators = [];
		editor.state.viewport.x = 0;
		editor.state.viewport.y = 0;
		editor.resize(1000, 600);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot(screenshot);
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
