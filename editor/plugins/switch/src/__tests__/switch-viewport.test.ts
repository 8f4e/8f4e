import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import initView from '@8f4e/web-ui';
import { AsciiRenderer } from '@8f4e/web-ui-testing';
import { expect, test } from 'vitest';
import { createSwitchPlugin } from '../index';

test('switch plugin draws off and on values', async () => {
	const width = 512;
	const height = 256;
	const ascii = new AsciiRenderer(width, height);
	const fixture = await setupCompiledBlockTest(
		`8f4e/v1
entry main
module controls
; @pos 4 2
int off 0
int on 1
; @switch &off
; @switch &on
moduleEnd
entryEnd`,
		{
			blockName: 'controls',
			plugin: ({ memory }) => createSwitchPlugin({ getMemory: () => memory, writeMemory: () => {} }),
		}
	);
	const { store, events, renderRegistry, memoryViews } = fixture;
	setTestViewportSizeAtOrigin(fixture.state.viewport, width, height);
	const colors = {
		canvas: '#000',
		surface: '#111',
		primary: '#336699',
		ink: '#ffcc00',
	};
	store.set('editorConfig.color', colors);

	const renderer = await initView(store, events, ascii, memoryViews, {
		loading: store.loading,
		renderRegistry,
	});
	try {
		renderer.renderFrame();
		await expect(`${ascii.toText()}\n`).toMatchFileSnapshot('./__snapshots__/switch-values.viewport.snap');
		fixture.update([
			'module controls',
			'; @pos 4 2',
			'int off 0',
			'int on 1',
			'push 0 ; @switch &off',
			'drop ; @switch &on',
			'moduleEnd',
		]);
		// Source edits resolve project config again; reapply this drawing fixture's explicit palette.
		store.set('editorConfig.color', colors);
		renderer.renderFrame();
		await expect(`${ascii.toText()}\n`).toMatchFileSnapshot('./__snapshots__/trailing-switches.viewport.snap');
	} finally {
		renderer.destroy();
	}
});
