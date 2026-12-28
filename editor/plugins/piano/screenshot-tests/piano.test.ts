import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import initView from '@8f4e/web-ui';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { createPianoPlugin } from '../src/index';

test('piano plugin draws both octaves and runtime pressed notes', async ({ onTestFinished }) => {
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 512;
	canvas.style.background = '#000';
	document.body.append(canvas);
	onTestFinished(() => canvas.remove());
	const { state, store, events, compiled, renderRegistry, memoryViews } = await setupCompiledBlockTest(
		`8f4e/v1
entry main
module audio
; @pos 4 3
int[] notes 8
int count 6
; @piano &notes &count 48
; @piano &notes &count 60
moduleEnd
entryEnd`,
		{ blockName: 'audio', plugin: createPianoPlugin({ writeMemory: () => {} }) }
	);
	setTestViewportSizeAtOrigin(state.viewport, canvas.width, canvas.height);
	const memory = compiled.memoryPlan.modules.audio.memory;
	[48, 49, 52, 60, 61, 64].forEach((note, index) => {
		memoryViews.int32[memory.notes.allocationUnitAddress + index] = note;
	});

	const renderer = await initView(store, events, new Engine(canvas), memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot();
	} finally {
		renderer.destroy();
	}
});
