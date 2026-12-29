import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import initView from '@8f4e/web-ui';
import { AsciiRenderer } from '@8f4e/web-ui-testing';
import { expect, test } from 'vitest';
import { createButtonPlugin } from '../index';

test('button plugin draws off and on values', async () => {
	const width = 512;
	const height = 256;
	const ascii = new AsciiRenderer(width, height);
	const { block, store, state, events, renderRegistry, memoryViews } = await setupCompiledBlockTest(
		`8f4e/v1
entry main
module controls
int off 0
int on 1
; @button &off
; @button &on
moduleEnd
entryEnd`,
		{ blockName: 'controls', plugin: createButtonPlugin({ writeMemory: () => {} }) }
	);
	setTestViewportSizeAtOrigin(state.viewport, width, height);
	block.gridX = 4;
	block.gridY = 2;
	block.x = 32;
	block.y = 32;
	state.editorConfig.color = {
		canvas: '#000',
		surface: '#111',
		primary: '#336699',
		ink: '#ffcc00',
	};

	const renderer = await initView(store, events, ascii, memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(`${ascii.toText()}\n`).toMatchFileSnapshot('./__snapshots__/button-values.viewport.snap');
	} finally {
		renderer.destroy();
	}
});
