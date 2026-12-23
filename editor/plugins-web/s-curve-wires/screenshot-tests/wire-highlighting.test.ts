import { compileProject, parseProjectSource } from '@8f4e/compiler';
import initEditor, { type EditorPlugin, type EditorPluginContext } from '@8f4e/editor-core';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import { Engine } from 'glugglugglug';
import { expect, onTestFinished, test, vi } from 'vitest';
import { sCurveWiresPlugin } from '../src';

test.each([false, true])('highlights connected wires with reduced motion %s', async reducedMotion => {
	const project = parseProjectSource(`8f4e/v1
note colors
; @config color.stroke rgba(133,133,133,0.5)
noteEnd
entry main
module oscillator
; @pos 2 2
float output 0.5
moduleEnd
module amplifier
; @pos 45 8
float* input &oscillator:output
float output 0.25
moduleEnd
module mixer
; @pos 2 14
float& input &amplifier:output
float output 0.25
moduleEnd
module speaker
; @pos 45 20
float* input &mixer:output
moduleEnd
entryEnd`);
	const compiled = await compileProject(project);
	const { minPages, maxPages } = compiled.memoryImportLimits;
	const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const { instance } = await WebAssembly.instantiate(new Uint8Array(compiled.codeBuffer), { host: { memory } });
	(instance.exports.initDefaults as CallableFunction)();

	const canvas = document.createElement('canvas');
	canvas.width = 800;
	canvas.height = 400;
	document.body.append(canvas);
	onTestFinished(() => canvas.remove());

	let context!: EditorPluginContext;
	const captureContext: EditorPlugin = {
		id: 'capture-context',
		setup: services => {
			context = services;
			return () => {};
		},
	};
	const query = '(prefers-reduced-motion: reduce)';
	const matchMedia = window.matchMedia.bind(window);
	const preference = matchMedia(query);
	Object.defineProperty(preference, 'matches', { value: reducedMotion });
	const media = vi
		.spyOn(window, 'matchMedia')
		.mockImplementation(value => (value === query ? preference : matchMedia(value)));
	onTestFinished(() => media.mockRestore());
	const renderer = new Engine(canvas);
	const editor = await initEditor(canvas, {
		renderer,
		initialProject: project,
		plugins: [configDirectivePlugin, sCurveWiresPlugin, captureContext],
	});
	onTestFinished(() => editor.dispose());
	editor.pauseRendering();
	context.events.dispatch('compilationSucceeded', { memoryRef: memory });
	context.store.set('compiler.result', {
		...compiled,
		inputRevision: editor.state.compilerInputRevision,
		memoryGeneration: 1,
	});
	editor.state.viewport.x = 0;
	editor.state.viewport.y = 0;

	const clock = vi.spyOn(performance, 'now').mockReturnValue(1000);
	onTestFinished(() => clock.mockRestore());
	const { gl } = renderer;
	const { blocks } = editor.state.project.activeLevel;
	const inputs = ['amplifier', 'mixer', 'speaker'].map(name => blocks.find(block => block.name === name)!);
	const readInputAlphas = () => {
		// At the start of a traversal, the pulse has yet to enter any wire.
		clock.mockReturnValue(0);
		editor.renderFrame();
		const { hGrid, vGrid } = editor.state.viewport;
		return inputs.map(block => {
			// The input is on the third display row, with no connector sprites over the wires.
			const x = block.x + Math.round(1.5 * vGrid);
			const y = block.y + Math.round(2.5 * hGrid);
			const pixel = new Uint8Array(4);
			gl.readPixels(x, canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return pixel[3];
		});
	};

	const unselected = readInputAlphas();
	for (const alpha of unselected) {
		expect(alpha).toBeGreaterThan(0);
		expect(alpha).toBeLessThan(255);
	}
	context.store.set('project.activeLevel.selectedBlock', inputs[0]);
	expect(readInputAlphas()).toEqual([255, 255, unselected[2]]);
	context.store.set('project.activeLevel.selectedBlock', inputs[1]);
	expect(readInputAlphas()).toEqual([unselected[0], 255, 255]);

	const pixelsAt = (frameTime: number) => {
		clock.mockReturnValue(frameTime);
		editor.renderFrame();
		const pixels = new Uint8Array(canvas.width * canvas.height * 4);
		gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
		return pixels;
	};
	const first = pixelsAt(1250);
	const second = pixelsAt(1500);
	expect(first.some((value, index) => value !== second[index])).toBe(!reducedMotion);
	const containsOpaqueShade = (pixels: Uint8Array, shade: number) =>
		pixels.some(
			(value, index) =>
				index % 4 === 0 &&
				value === shade &&
				pixels[index + 1] === shade &&
				pixels[index + 2] === shade &&
				pixels[index + 3] === 255
		);
	expect(containsOpaqueShade(first, 255)).toBe(!reducedMotion);

	context.store.set('editorConfig.color', {
		stroke: 'rgba(133,133,133,0.5)',
		canvas: '#fff',
		surface: '#fff',
		ink: '#000',
	});
	const light = pixelsAt(1250);
	expect(containsOpaqueShade(light, 0)).toBe(!reducedMotion);
});
