import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { connectorsPlugin } from '@8f4e/editor-plugin-connectors';
import { wiresPlugin } from '@8f4e/editor-plugin-wires';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';

const source = `8f4e/v1
signature tick
; @pos 3 2
signatureEnd
signature transform
; @pos 3 23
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
; @pos 60 14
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
; @pos 3 9
fn& tick advance counter:tick
fn& transform shape double
call advance
call shape 0.5
drop
moduleEnd
entryEnd`;

test('draws fixed callable wires to functions and exposed group entries', async () => {
	const project = parseProjectSource(source);
	const compiled = await compileProject(project);
	const canvas = document.createElement('canvas');
	canvas.width = 1000;
	canvas.height = 500;
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: project,
		plugins: [
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
			connectorsPlugin,
			wiresPlugin,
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
		context.store.set(
			'project.activeLevel.blocks',
			editor.state.project.activeLevel.blocks.filter(block => block.name !== 'env')
		);
		context.store.set('compiler.result', {
			...compiled,
			inputRevision: editor.state.compilerInputRevision,
			memoryGeneration: 1,
		});
		context.store.set('viewport.x', 0);
		context.store.set('viewport.y', 0);
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('callable-bindings');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
