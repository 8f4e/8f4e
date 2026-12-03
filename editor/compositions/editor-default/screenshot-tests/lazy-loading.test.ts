import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type Editor, type EditorPluginContext, getEditorBlockId } from '@8f4e/editor-core';
import { createLazyPluginLoaderPlugin, hasDirective } from '@8f4e/editor-plugin-lazy-loader';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test, vi } from 'vitest';

const source = `8f4e/v1
constants env
; @pos 120 60
constantsEnd
entry main
module audio
; @pos 4 3
float[] points 8 -1 -0.5 0 0.5 1 0.5 0 -0.5
; @plot &points count(points) -1 1
moduleEnd
entryEnd`;

test.each(['project load', 'source edit', 'group navigation'] as const)(
	'loads and renders plot through %s',
	async trigger => {
		const project = parseProjectSource(
			trigger === 'group navigation'
				? source
						.replace('module audio', 'group audioGroup\nentry main\nmodule audio')
						.replace('moduleEnd\nentryEnd', 'moduleEnd\nentryEnd\ngroupEnd\nentryEnd')
				: source
		);
		const compiled = await compileProject(project);
		const { minPages, maxPages } = compiled.memoryImportLimits;
		const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
		const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
		(instance.exports.initDefaults as CallableFunction)();
		const load = vi.fn(() => import('@8f4e/editor-plugin-plot').then(module => module.plotPlugin));
		const canvas = document.createElement('canvas');
		canvas.width = 768;
		canvas.height = 512;
		canvas.style.width = '768px';
		canvas.style.height = '512px';
		document.body.append(canvas);
		let editor: Editor | undefined;
		let context!: EditorPluginContext;
		try {
			editor = await initEditor(canvas, {
				renderer: new Engine(canvas),
				initialProject:
					trigger === 'source edit'
						? parseProjectSource(source.replace('; @plot &points count(points) -1 1\n', ''))
						: project,
				plugins: [
					{
						id: 'test-artifacts',
						setup: services => {
							context = services;
							return () => {};
						},
					},
					createLazyPluginLoaderPlugin([
						{ id: 'plot', scope: 'view', matches: directives => hasDirective(directives, 'plot'), load },
					]),
				],
			});
			editor.state.editorMode = 'edit';
			editor.pauseRendering();
			context.events.dispatch('compilationSucceeded', { memoryRef: memory });
			const publishResult = () =>
				context.store.set('compiler.result', {
					...compiled,
					inputRevision: context.store.getState().compilerInputRevision,
					memoryGeneration: 1,
				});
			if (trigger !== 'source edit') publishResult();
			if (trigger === 'group navigation') {
				expect(load).not.toHaveBeenCalled();
				context.events.dispatch('pointermove', { buttons: 1, movementX: 64, movementY: 96 });
				editor.renderFrame();
				await expect(canvas).toMatchScreenshot('parent-viewport-before-group');
				const group = editor.state.project.activeLevel.blocks.find(block => block.name === 'audioGroup')!;
				context.store.set('project.activeLevel.selectedBlock', group);
				editor.renderFrame();
				await expect(canvas).toMatchScreenshot('parent-selection-before-group');
				editor.navigation.openGroup(getEditorBlockId(group));
			}
			const block = editor.state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
			if (trigger === 'source edit') {
				expect(load).not.toHaveBeenCalled();
				applyCodeBlockSourceEdits(context.store, [{ codeBlock: block, code: project.execution[0].code }]);
				publishResult();
			}
			await expect.poll(() => block.gaps.find(gap => gap.displayRow === 3)?.heightInRows).toBe(8);
			expect(load).toHaveBeenCalledOnce();
			editor.renderFrame();
			await expect(canvas).toMatchScreenshot(`plot-after-${trigger.replace(' ', '-')}`);
			if (trigger === 'group navigation') {
				context.events.dispatch('pointermove', { buttons: 1, movementX: 128, movementY: 160 });
				editor.navigation.goToRoot();
				expect(editor.state.viewport).toMatchObject({ x: -64, y: -96 });
				editor.renderFrame();
				const group = editor.state.project.activeLevel.blocks.find(block => block.name === 'audioGroup')!;
				expect(editor.state.project.activeLevel.selectedBlock).toBe(group);
				await expect(canvas).toMatchScreenshot('parent-selection-before-group');
				editor.navigation.openGroup(getEditorBlockId(group));
				expect(editor.state.viewport).toMatchObject({ x: -128, y: -160 });
				await expect.poll(() => block.gaps.find(gap => gap.displayRow === 3)?.heightInRows).toBe(8);
				expect(load).toHaveBeenCalledOnce();
			}
		} finally {
			editor?.dispose();
			canvas.remove();
		}
	}
);
