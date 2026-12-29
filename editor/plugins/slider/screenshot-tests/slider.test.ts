import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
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
	const { state, store, events, renderRegistry, memoryViews, block } = await setupCompiledBlockTest(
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
	setTestViewportSizeAtOrigin(state.viewport, canvas.width, canvas.height);

	const renderer = await initView(store, events, new Engine(canvas), memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot();
		const other = store.layout.createContribution({ order: -1 });
		other.update(block, { gaps: [{ sourceLineIndex: block.code.indexOf('; @slider &minimum 0 1'), heightInRows: 1 }] });
		const removeDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock, state }) => {
			const gap = other.getGap(codeBlock, 0);
			if (!gap) return;
			const x = (codeBlock.lineNumberColumnWidth + 2) * state.viewport.vGrid;
			draw.drawFill(
				x,
				gap.startGridRow * state.viewport.hGrid,
				PALETTE_INDICES.secondaryBase,
				codeBlock.width - x,
				gap.heightInRows * state.viewport.hGrid
			);
		});
		try {
			renderer.renderFrame();
			await expect(canvas).toMatchScreenshot('shared-source-line-gaps');
		} finally {
			removeDrawer();
			other.dispose();
		}
	} finally {
		renderer.destroy();
	}
});
