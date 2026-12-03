import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type EditorPluginContext } from '@8f4e/editor-core';
import { codeBlockBackgroundPlugin } from '@8f4e/editor-plugin-code-block-background';
import { codeRenderingPlugin } from '@8f4e/editor-plugin-code-rendering';
import { createKeyboardEditingPlugin } from '@8f4e/editor-plugin-keyboard-editing';
import { createMouseInputPlugin } from '@8f4e/editor-plugin-mouse-input';
import { createSliderPlugin } from '@8f4e/editor-plugin-slider';
import { setSourceCaret } from '@8f4e/editor-state';
import { getTestSourceCaret } from '@8f4e/editor-state-testing';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';

test.each(['view', 'edit'] as const)('hands keyboard focus to the slider in %s mode', async mode => {
	const project = parseProjectSource(`8f4e/v1
constants env
; @pos 100 100
constantsEnd
entry main
module controls
; @pos 4 10
float gain 0.2
; @slider &gain 0 1 0.1
moduleEnd
entryEnd`);
	const compiled = await compileProject(project);
	const { minPages, maxPages } = compiled.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
	(instance.exports.initDefaults as CallableFunction)();
	const values = new Float32Array(memory.buffer);
	const address = compiled.memoryPlan.modules.controls.memory.gain.allocationUnitAddress;
	const canvas = document.createElement('canvas');
	canvas.width = 360;
	canvas.height = 192;
	document.body.append(canvas);
	let context!: EditorPluginContext;
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		initialProject: project,
		plugins: [
			codeBlockBackgroundPlugin,
			codeRenderingPlugin,
			createKeyboardEditingPlugin({ inputTarget: canvas }),
			createMouseInputPlugin({ inputTarget: canvas }),
			createSliderPlugin({
				getMemory: () => memory,
				writeMemory: (target, value) => {
					values[target.byteAddress / 4] = value;
				},
			}),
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
		const { store, events } = context;
		const state = editor.state;
		events.dispatch('compilationSucceeded', { memoryRef: memory });
		store.set('compiler.result', { ...compiled, inputRevision: state.compilerInputRevision, memoryGeneration: 1 });
		if (mode === 'edit') {
			events.dispatch('enterEditMode');
			await expect.poll(() => state.loadingIndicators.find(item => item.id === 'text-editing')?.status).toBe('done');
		}
		store.set('viewport.x', 0);
		store.set('viewport.y', 8 * state.viewport.hGrid);
		const block = state.project.activeLevel.blocks.find(block => block.name === 'controls')!;
		store.set('project.activeLevel.selectedBlock', block);
		setSourceCaret(store, 3, 2);
		canvas.focus();
		const revision = state.projectChange.revision;
		await userEvent.keyboard('{ArrowDown}{ArrowRight}');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: block.gaps[0].focusTarget });
		expect(values[address]).toBeCloseTo(0.3);
		expect(block.focus).toEqual({
			kind: 'gap',
			focusTarget: block.gaps[0].focusTarget,
			visualColumn: 2,
			sourceLineIndex: 3,
		});
		if (mode === 'edit') {
			editor.renderFrame();
			await expect(canvas).toMatchScreenshot('focused-slider');
		}
		await userEvent.keyboard('{ArrowLeft}{ArrowDown}');
		expect(values[address]).toBeCloseTo(0.2);
		expect(block.focus.kind).toBe('source');
		expect(block.focus).toMatchObject({ kind: 'source', row: 4, col: 2 });
		await userEvent.keyboard('{ArrowUp}');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: block.gaps[0].focusTarget });
		const gap = block.gaps[0];
		const sliderPoint = {
			x: block.x - state.viewport.x + 60,
			y: block.y - state.viewport.y + gap.startGridRow * state.viewport.hGrid + 8,
		};
		await userEvent.click(canvas, { position: sliderPoint });
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: gap.focusTarget });
		await userEvent.click(canvas, {
			position: { x: block.x - state.viewport.x + 40, y: block.y - state.viewport.y + state.viewport.hGrid + 8 },
		});
		expect(block.focus.kind).toBe('source');
		const previousColumn = getTestSourceCaret(block).col;
		await userEvent.click(canvas, { position: { x: 350, y: 180 } });
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		await userEvent.click(canvas, { position: sliderPoint });
		expect(state.project.activeLevel.selectedBlock).toBe(block);
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: gap.focusTarget });
		expect(block.focus).toMatchObject({ kind: 'gap', sourceLineIndex: 3 });
		expect(block.focus).not.toHaveProperty('row');
		const valueAfterClick = values[address];
		await userEvent.keyboard('{ArrowRight}');
		expect(values[address]).toBeCloseTo(valueAfterClick + 0.1);
		await userEvent.keyboard('{Escape}');
		expect(block.focus.kind).toBe('source');
		expect(block.focus).toMatchObject({ kind: 'source', row: 3, col: previousColumn });
		expect(state.editorMode).toBe(mode);
		if (mode === 'view') {
			await userEvent.keyboard('x');
			expect(state.loadingIndicators.some(item => item.id === 'text-editing')).toBe(false);
		}
		expect(state.projectChange.revision).toBe(revision);
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
