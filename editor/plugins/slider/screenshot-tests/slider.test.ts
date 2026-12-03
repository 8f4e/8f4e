import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import initView from '@8f4e/web-ui';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { createSliderPlugin } from '../src/index';

test('slider plugin draws minimum middle and maximum values', async ({ onTestFinished }) => {
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 512;
	canvas.style.background = '#000';
	document.body.append(canvas);
	onTestFinished(() => canvas.remove());
	const { store, events, renderRegistry, memoryViews, block, update } = await setupCompiledBlockTest(
		`8f4e/v1
entry main
module audio
; @pos 4 3
float minimum 0.0
float middle 0.5
float maximum 1.0
; @slider &minimum 0 1
; @slider &middle 0 1 0.01
; @slider &maximum 0 1
moduleEnd
entryEnd`,
		{
			blockName: 'audio',
			plugin: ({ memory }) => createSliderPlugin({ getMemory: () => memory, writeMemory: () => {} }),
		}
	);
	events.dispatch('resize', { canvasWidth: canvas.width, canvasHeight: canvas.height });

	const renderer = await initView(store, events, new Engine(canvas), memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot();
		update(
			block.code
				.filter(line => line !== '; @slider &middle 0 1 0.01')
				.map(line => (line === '; @slider &minimum 0 1' ? `${line} @slider &middle 0 1 0.01` : line))
		);
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot('chained-sliders');
	} finally {
		renderer.destroy();
	}
});
