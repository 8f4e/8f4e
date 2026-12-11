import { resolvePalette } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFrameBlockPositionsFixture } from './__tests__/blockPositionsFixture';
import { createFakeWebGl } from './__tests__/fake-webgl';
import { wiresPlugin } from './index';
import { LINE_INSTANCE_BYTE_STRIDE, LINE_INSTANCE_LAYOUT } from './line-drawer/line-instance';

const source = `8f4e/v1
entry main
module source
; @pos 50 1
float output 1
moduleEnd
module sink
; @pos 2 1
float* input &source:output
moduleEnd
entryEnd`;

const cleanups: Array<() => void> = [];

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.restoreAllMocks();
});

async function setup(text = source, installed = true) {
	const { project, compiled, memoryViews } = await compileTestProgram(text);
	const harness = createPluginTestHarness({ getWordFromMemory: address => memoryViews.int32[address] });
	const { events, state, renderRegistry, install, publishCompileResult } = harness;
	cleanups.push(harness.dispose);
	const uninstall = installed ? install(wiresPlugin) : undefined;
	events.dispatch('loadProject', { project });
	publishCompileResult(compiled, state.compilerInputRevision);
	const gl = createFakeWebGl();
	const layers = renderRegistry.attachRenderLayers({ gl, palette: resolvePalette({}) });
	const render = () => {
		gl.drawArraysInstanced.mockClear();
		layers.draw('afterSprites', {
			state,
			viewport: state.viewport,
			memoryViews,
			blockPositions: createFrameBlockPositionsFixture(state),
		});
	};
	cleanups.push(() => layers.destroy());
	return { state, events, install, gl, layers, render, uninstall };
}

describe('wires plugin', () => {
	it('hides wires during dialogs and highlights connections to either selected endpoint', async () => {
		const { state, gl, render } = await setup();
		state.dialogStack.push({ id: 'test', title: 'Test', text: '', buttons: [] });
		render();
		expect(gl.drawArraysInstanced).not.toHaveBeenCalled();
		state.dialogStack = [];
		const palette = resolvePalette({});
		const level = state.project.activeLevel;
		for (const selection of ['sink', 'source', undefined]) {
			level.selectedBlock = selection ? level.blocks.find(block => block.name === selection)! : undefined;
			render();
			expect(gl.drawArraysInstanced).toHaveBeenCalledOnce();
			const bytes = gl.bufferSubData.mock.calls.at(-1)![2] as Uint8Array;
			const stroke = selection ? palette.rgba.strokeStrong : palette.rgba.strokeBase;
			expect(new DataView(bytes.buffer, bytes.byteOffset).getFloat32(LINE_INSTANCE_LAYOUT.dashed, true)).toBe(0);
			expect([...bytes.slice(20, 24)]).toEqual(stroke.map(component => Math.round(component * 255)));
		}
	});

	it('can install after the project and renderer are already initialized', async () => {
		const { install, gl, render } = await setup(source, false);
		const uninstallWires = install(wiresPlugin);
		render();
		expect(gl.drawArraysInstanced).toHaveBeenCalledOnce();
		uninstallWires();
		render();
		expect(gl.drawArraysInstanced).not.toHaveBeenCalled();
	});

	it('batches dashed callable wires with solid memory wires and highlights both styles', async () => {
		const { state, gl, render } = await setup(`8f4e/v1
signature transform
param float value
signatureEnd float
function double
param float value
push value
mul 2.0
functionEnd float
entry main
module source
float output 1
moduleEnd
module sink
float* input &source:output
fn& transform shape double
call shape 0.5
drop
moduleEnd
entryEnd`);
		const palette = resolvePalette({});
		const level = state.project.activeLevel;
		const sink = level.blocks.find(block => block.name === 'sink');
		for (const selected of [false, true]) {
			level.selectedBlock = selected ? sink : undefined;
			render();
			expect(gl.drawArraysInstanced).toHaveBeenCalledOnce();
			expect(gl.drawArraysInstanced.mock.calls[0][3]).toBe(2);
			const bytes = gl.bufferSubData.mock.calls.at(-1)![2] as Uint8Array;
			const view = new DataView(bytes.buffer, bytes.byteOffset);
			expect(view.getFloat32(LINE_INSTANCE_LAYOUT.dashed, true)).toBe(0);
			expect(view.getFloat32(LINE_INSTANCE_BYTE_STRIDE + LINE_INSTANCE_LAYOUT.dashed, true)).toBe(1);
			const stroke = selected ? palette.rgba.strokeStrong : palette.rgba.strokeBase;
			const expectedColor = stroke.map(component => Math.round(component * 255));
			for (const offset of [0, LINE_INSTANCE_BYTE_STRIDE]) {
				expect([...bytes.slice(offset + LINE_INSTANCE_LAYOUT.color, offset + LINE_INSTANCE_BYTE_STRIDE)]).toEqual(
					expectedColor
				);
			}
		}
	});

	it('owns palette changes, GPU memory release, and disposal', async () => {
		const { state, events, gl, layers, render, uninstall } = await setup();
		const palette = resolvePalette({ stroke: '#ff0000' });
		layers.loadPalette(palette);
		render();
		const bytes = gl.bufferSubData.mock.calls.at(-1)![2] as Uint8Array;
		expect([...bytes.slice(20, 24)]).toEqual(palette.rgba.strokeBase.map(component => Math.round(component * 255)));
		layers.releaseMemory();
		const uploads = gl.bufferData.mock.calls.length;
		render();
		expect(gl.bufferData).toHaveBeenCalledTimes(uploads + 1);
		uninstall!();
		events.dispatch('gridSizeChanged');
		state.project.activeLevel.selectedBlock = undefined;
		render();
		expect(gl.drawArraysInstanced).not.toHaveBeenCalled();
		expect(gl.deleteBuffer).toHaveBeenCalledOnce();
	});
});
