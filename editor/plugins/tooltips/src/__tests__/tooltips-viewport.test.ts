import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileTestProgram } from '@8f4e/editor-plugin-testing/program';
import { setSourceCaret } from '@8f4e/editor-state';
import initView from '@8f4e/web-ui';
import { AsciiRenderer } from '@8f4e/web-ui-testing';
import { expect, onTestFinished, test, vi } from 'vitest';
import { tooltipsPlugin } from '../index';

test.each([
	{ name: 'instruction stack analysis', row: 4, inline: false, call: false },
	{ name: 'live memory values', row: 1, inline: false, call: false },
	{ name: 'inline arithmetic operand', row: 3, inline: true, call: false },
	{ name: 'continued arithmetic operand', row: 3, inline: true, call: false, continued: true },
	{ name: 'named call signature', row: 1, inline: false, call: true },
	{ name: 'documented call', row: 1, inline: false, call: true, documented: true },
])('tooltips plugin draws $name', async ({ name, row, inline, call, continued, documented }) => {
	const now = vi.spyOn(performance, 'now').mockReturnValue(0);
	onTestFinished(() => now.mockRestore());
	const width = 768;
	const height = 320;
	const ascii = new AsciiRenderer(width, height);
	const { project, compiled, memoryViews } = await compileTestProgram(
		call
			? `8f4e/v1
entry main
module controls
call mix 0.2 0.8
drop
moduleEnd
entryEnd
function mix
${documented ? '; @doc Combines two values.\n; @returns Sum of the inputs.\n; @param left First value.\n' : ''}param float left
${documented ? '; @param right Second value.\n' : ''}param float right
push left
push right
add
functionEnd float`
			: `8f4e/v1
entry main
module controls
int value 42
push 1
${inline ? (continued ? 'add ; operand below\n- 2 ; right operand' : 'add 2') : 'push 2\nadd'}
drop
moduleEnd
entryEnd`
	);
	const { state, store, events, renderRegistry, install, publishCompileResult, dispose } = createPluginTestHarness();
	onTestFinished(dispose);
	store.set('editorMode', 'edit');
	install(tooltipsPlugin);
	state.viewport.width = width;
	state.viewport.height = height;
	events.dispatch('loadProject', { project });
	store.set('editorMode', 'edit');
	publishCompileResult(compiled, state.compilerInputRevision);
	const codeBlock = state.project.activeLevel.blocks.find(block => block.name === 'controls')!;
	codeBlock.gridX = 55;
	codeBlock.gridY = 4;
	codeBlock.x = 440;
	codeBlock.y = 64;
	store.set('project.activeLevel.selectedBlock', codeBlock);
	setSourceCaret(store, row, 0);
	if (!call) memoryViews.int32[compiled.memoryPlan.modules.controls.memory.value.allocationUnitAddress] = 42;

	const renderer = await initView(store, events, ascii, memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	now.mockReturnValue(1000);
	try {
		renderer.renderFrame();
		await expect(`${ascii.toText()}\n`).toMatchFileSnapshot(
			`./__snapshots__/${name.replaceAll(' ', '-')}.viewport.snap`
		);
	} finally {
		renderer.destroy();
	}
});
