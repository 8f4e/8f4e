import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import initView from '@8f4e/web-ui';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { plotPlugin } from '../src/index';

test('plot plugin renders its directive', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 512;
	canvas.style.background = '#000';
	document.body.append(canvas);
	const test = await setupCompiledBlockTest(
		[
			'module audio',
			'; @pos 4 3',
			'float[] samples 64',
			'float[] points 8 -1 -0.5 0 0.5 1 0.5 0 -0.5',
			'; @plot &samples count(samples) -1 1',
			'; @plot &points count(points) -1 1',
			'moduleEnd',
		],
		{ blockName: 'audio', plugin: plotPlugin }
	);
	setTestViewportSizeAtOrigin(test.state.viewport, canvas.width, canvas.height);
	const memory = test.compiled.memoryPlan.modules.audio.memory.samples;
	for (let index = 0; index < 64; index++)
		test.memoryViews.float32[memory.allocationUnitAddress + index] = Math.sin((index * Math.PI) / 16);

	const renderer = await initView(test.store, test.events, new Engine(canvas), test.memoryViews, {
		loading: test.store.loading,
		renderRegistry: test.renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot();
	} finally {
		renderer.destroy();
		canvas.remove();
	}
});
