import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { compileCurrentProject, compileTestProject } from '@8f4e/editor-plugin-testing/compile';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import { applyCodeBlockSourceEdits, claimGapFocus, releaseGapFocus } from '@8f4e/editor-state';
import { expect, it, onTestFinished } from 'vitest';
import { stackProducersPlugin } from './index';

async function setup(blockType = 'module', code = ['push 2', 'push 3', 'add', 'push 4', 'mul'], functions = '') {
	const { project, compiled } = await compileTestProject(
		blockType === 'module'
			? `8f4e/v1\nentry main\nmodule test\n${code.join('\n')}\ndrop\nmoduleEnd\nentryEnd\n${functions}`
			: `8f4e/v1\nfunction test\n${code.join('\n')}\nfunctionEnd int`
	);
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { events, store, state, renderRegistry } = harness;
	events.dispatch('loadProject', { project });
	const block = state.project.activeLevel.blocks.find(block => block.name === 'test')!;
	harness.publishCompileResult(compiled, state.compilerInputRevision);
	let disposeProducers = harness.install(stackProducersPlugin);
	const draw = createDrawContextMock();
	const memoryViews = createTestMemoryViews();
	const drawBackground = () => {
		draw.clear();
		renderRegistry.drawCodeBlockTextBackgrounds({
			draw,
			state,
			codeBlock: block,
			memoryViews,
		});
		return draw.drawFill.mock.calls;
	};
	const select = (row: number) => {
		store.set('project.activeLevel.selectedBlock', block);
		store.set('project.activeLevel.selectedBlock.focus.row', row);
	};
	return {
		...harness,
		block,
		select,
		drawBackground,
		disposeProducers: () => disposeProducers(),
		reinstall: () => {
			disposeProducers();
			disposeProducers = harness.install(stackProducersPlugin);
		},
	};
}

it.each(['module', 'function'])(
	'highlights only immediate producers in a %s and follows the selected row',
	async blockType => {
		const test = await setup(blockType);
		test.select(5);
		expect(test.drawBackground().map(([, y]) => y)).toEqual([48, 64]);
		test.select(3);
		expect(test.drawBackground().map(([, y]) => y)).toEqual([16, 32]);
		test.select(1);
		expect(test.drawBackground()).toEqual([]);
		test.store.set('project.activeLevel.selectedBlock', undefined);
		expect(test.drawBackground()).toEqual([]);
	}
);

it('prepares coordinates from settled gaps, block width, and grid dimensions', async () => {
	const test = await setup();
	test.select(5);
	const contribution = test.store.layout.createContribution();
	onTestFinished(contribution.dispose);
	contribution.update(test.block, {
		gaps: [{ sourceLineIndex: 2, heightInRows: 2 }],
		minGridWidth: 40,
	});
	expect(test.drawBackground()).toEqual([
		[0, 80, PALETTE_INDICES.secondaryAlpha30, test.block.width, 16],
		[0, 96, PALETTE_INDICES.secondaryAlpha30, test.block.width, 16],
	]);
	test.state.viewport.hGrid = 20;
	test.events.dispatch('gridSizeChanged');
	expect(test.drawBackground().map(([, y]) => y)).toEqual([100, 120]);
});

it('hides producer highlights while a widget owns focus', async () => {
	const test = await setup();
	test.select(5);
	const contribution = test.store.layout.createContribution();
	onTestFinished(contribution.dispose);
	const focusTarget = Symbol();
	contribution.update(test.block, { gaps: [{ sourceLineIndex: 5, heightInRows: 1, focusTarget }] });
	expect(test.drawBackground()).toHaveLength(2);
	claimGapFocus(test.store, test.block, focusTarget);
	expect(test.drawBackground()).toEqual([]);
	releaseGapFocus(test.store);
	expect(test.drawBackground()).toHaveLength(2);
});

it('clears outdated producer rows after edits, including when installed after an edit, until recompilation succeeds', async () => {
	const test = await setup();
	test.select(5);
	expect(test.drawBackground()).toHaveLength(2);
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: test.block, code: [...test.block.code.slice(0, 1), '; inserted', ...test.block.code.slice(1)] },
	]);
	expect(test.drawBackground()).toEqual([]);
	test.reinstall();
	test.select(6);
	expect(test.drawBackground()).toEqual([]);
	const { compiled, inputRevision } = await compileCurrentProject(test.state, {
		includeStackAnalysis: true,
	});
	test.publishCompileResult(compiled, inputRevision);
	expect(test.drawBackground().map(([, y]) => y)).toEqual([64, 80]);
});

it('unregisters its background drawer on disposal', async () => {
	const test = await setup();
	test.select(5);
	expect(test.drawBackground()).toHaveLength(2);
	test.disposeProducers();
	expect(test.drawBackground()).toEqual([]);
});

it('isolates producer state between editors', async () => {
	const first = await setup();
	const second = await setup();
	first.select(3);
	second.select(5);
	expect(first.drawBackground().map(([, y]) => y)).toEqual([16, 32]);
	expect(second.drawBackground().map(([, y]) => y)).toEqual([48, 64]);
});

it('draws one highlight when two consumed values come from the same call', async () => {
	const test = await setup('module', ['call pair', 'add'], 'function pair\npush 2\npush 3\nfunctionEnd int int');
	test.select(2);
	expect(test.drawBackground().map(([, y]) => y)).toEqual([16]);
});
