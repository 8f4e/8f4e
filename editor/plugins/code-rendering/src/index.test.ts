import { EventEmitter } from 'node:events';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import initState, { applyCodeBlockSourceEdits, EMPTY_DEFAULT_PROJECT, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { createEditorRenderRegistry, DrawContext } from '@8f4e/web-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { codeRenderingPlugin } from './index';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(code = ['module audio', 'int value 0', 'moduleEnd']) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	events.dispatch('loadProject', {
		project: { ...EMPTY_DEFAULT_PROJECT, execution: [{ type: 'module', id: 0, entry: 'main', code }] },
	});
	const state = store.getState();
	const block = state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
	const renderRegistry = createEditorRenderRegistry();
	const disposePlugin = codeRenderingPlugin.setup({
		store,
		events,
		renderRegistry,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
	});
	cleanups.push(() => {
		disposePlugin();
		store.dispose();
	});
	const draw = new DrawContext({ drawSprite: vi.fn() }, 8);
	const drawRows = vi.spyOn(draw, 'drawResolvedText');
	const drawFills = vi.spyOn(draw, 'drawFill');
	const memoryViews = {
		int8: new Int8Array(0),
		int16: new Int16Array(0),
		int32: new Int32Array(0),
		uint8: new Uint8Array(0),
		uint16: new Uint16Array(0),
		float32: new Float32Array(0),
		float64: new Float64Array(0),
	};
	const render = (codeBlock: EditorCodeBlock = block) => {
		drawRows.mockClear();
		drawFills.mockClear();
		renderRegistry.drawCodeBlock({ draw, state, codeBlock, memoryViews });
		return drawRows.mock.calls.map(([, , cells]) => cells);
	};
	return { store, events, emitter, state, block, render, drawRows, drawFills, renderRegistry };
}

it('refreshes nested block highlights after edits, layout contributions, and grid changes', () => {
	const test = setup(['module audio', 'if', 'push 1', 'ifEnd', 'moduleEnd']);
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(
		24,
		32,
		PALETTE_INDICES.surfaceRaised1,
		test.block.width - 24,
		16
	);
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	contribution.update(test.block, {
		gaps: [{ sourceLineIndex: 1, heightInRows: 2 }],
		minGridWidth: 40,
	});
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(24, 64, PALETTE_INDICES.surfaceRaised1, 296, 16);
	test.state.viewport.vGrid = 10;
	test.state.viewport.hGrid = 20;
	test.events.dispatch('gridSizeChanged');
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(30, 80, PALETTE_INDICES.surfaceRaised1, 370, 20);
	applyCodeBlockSourceEdits(test.store, [{ codeBlock: test.block, code: ['module audio', 'push 1', 'moduleEnd'] }]);
	test.render();
	expect(test.drawFills).not.toHaveBeenCalled();
});

it('draws line selection after nested highlights and before source text', () => {
	const test = setup(['module audio', 'if', 'push 1', 'ifEnd', 'moduleEnd']);
	test.store.set('project.activeLevel.selectedBlock', test.block);
	test.store.set('project.activeLevel.selectedBlock.focus.row', 2);
	test.render();
	expect(test.drawFills).toHaveBeenLastCalledWith(0, 32, PALETTE_INDICES.primarySoft, test.block.width, 16);
	expect(test.drawFills.mock.invocationCallOrder[0]).toBeLessThan(test.drawFills.mock.invocationCallOrder[1]);
	expect(test.drawFills.mock.invocationCallOrder[1]).toBeLessThan(test.drawRows.mock.invocationCallOrder[0]);
	test.store.set('project.activeLevel.selectedBlock', undefined);
	test.render();
	expect(test.drawFills).toHaveBeenCalledOnce();
});

it('prepares the selected gap and refreshes it on focus, layout, and grid changes', () => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', test.block);
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	const focusTarget = Symbol();
	contribution.update(test.block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2, focusTarget }] });
	test.store.set('project.activeLevel.selectedBlock.focus.row', 2);
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(0, 64, PALETTE_INDICES.primarySoft, test.block.width, 16);
	const lookup = vi.spyOn(test.block.gaps, 'find');
	test.store.set('project.activeLevel.selectedBlock.focus', {
		kind: 'gap',
		focusTarget,
		visualColumn: 0,
		sourceLineIndex: 1,
	});
	expect(lookup).toHaveBeenCalledOnce();
	lookup.mockClear();
	for (let frame = 0; frame < 3; frame++) {
		test.render();
		expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(0, 32, PALETTE_INDICES.primarySoft, test.block.width, 32);
	}
	expect(lookup).not.toHaveBeenCalled();
	lookup.mockRestore();
	contribution.update(test.block, { minGridWidth: 40, gaps: [{ sourceLineIndex: 1, heightInRows: 3, focusTarget }] });
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(0, 32, PALETTE_INDICES.primarySoft, 320, 48);
	setGridSize(test.state, test.events, { vGrid: 10, hGrid: 20 });
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(0, 40, PALETTE_INDICES.primarySoft, 400, 60);
	test.store.set('project.activeLevel.selectedBlock.focus', { kind: 'source', row: 2, col: 0, y: 0 });
	test.render();
	expect(test.drawFills).toHaveBeenCalledExactlyOnceWith(0, 100, PALETTE_INDICES.primarySoft, 400, 20);
	test.store.set('project.activeLevel.selectedBlock', undefined);
	test.render();
	expect(test.drawFills).not.toHaveBeenCalled();
});

it('clips folded block highlights and restores them when selected for editing', () => {
	const test = setup(['module audio', 'if', 'push 1', '; @hide', 'push 2', 'ifEnd', 'moduleEnd']);
	test.render();
	expect(test.block.displayModel.lines.map(line => line.text)).toEqual([...test.block.code.slice(0, 4), '...']);
	expect(test.drawFills.mock.calls[0]).toEqual([24, 32, PALETTE_INDICES.surfaceRaised1, test.block.width - 24, 32]);
	test.store.set('project.activeLevel.selectedBlock', test.block);
	test.render();
	expect(test.block.displayModel.lines.map(line => line.text)).toEqual(test.block.code);
	expect(test.drawFills.mock.calls[0]?.[4]).toBe(48);
	test.store.set('project.activeLevel.selectedBlock', undefined);
	test.render();
	expect(test.drawFills.mock.calls[0]?.[4]).toBe(32);
});

it('draws existing blocks when installed after loading and reuses prepared cells between frames', () => {
	const test = setup();
	const first = test.render();
	expect(first).toHaveLength(3);
	expect(test.drawRows.mock.calls.map(([x, y]) => [x, y])).toEqual([
		[8, 0],
		[8, 16],
		[8, 32],
	]);
	expect(test.render()[0]).toBe(first[0]);
});

it('colors named note headers and quote-aware directives after loading a project', () => {
	const test = setup();
	const directive = 'Example: "; @pos 1 2" ; @favorite';
	test.events.dispatch('loadProject', {
		project: { ...EMPTY_DEFAULT_PROJECT, notes: [{ id: 0, code: ['note named', directive, 'noteEnd'] }] },
	});
	const block = test.state.project.activeLevel.blocks.find(block => block.blockType === 'note')!;
	const rows = test.render(block);
	const prefix = block.lineNumberColumnWidth + 1;
	expect(rows[0][prefix]! >>> 16).toBe(PALETTE_INDICES.primaryBase);
	expect(rows[0][prefix + 5]! >>> 16).toBe(PALETTE_INDICES.inkBase);
	expect(rows[1][prefix]! >>> 16).toBe(PALETTE_INDICES.tertiaryBase);
	expect(rows[1][prefix + directive.indexOf('@pos')]! >>> 16).toBe(PALETTE_INDICES.tertiaryBase);
	expect(rows[1][prefix + directive.indexOf('@favorite')]! >>> 16).toBe(PALETTE_INDICES.inkBase);
});

it('refreshes quote-aware directive highlighting after a source edit', () => {
	const initial = 'push 1 ; @watch value';
	const updated = 'push "example; @watch value" ; @favorite';
	const test = setup(['module audio', initial, 'moduleEnd']);
	const prefix = test.block.lineNumberColumnWidth + 1;
	const initialRow = test.render()[1];
	expect(initialRow[prefix + initial.indexOf('@watch')]! >>> 16).toBe(PALETTE_INDICES.inkBase);
	expect(initialRow[prefix + initial.indexOf('@watch') + 1]! >>> 16).toBe(PALETTE_INDICES.tertiaryBase);

	applyCodeBlockSourceEdits(test.store, [{ codeBlock: test.block, code: ['module audio', updated, 'moduleEnd'] }]);
	const updatedRow = test.render()[1];
	expect(updatedRow[prefix + updated.indexOf('@watch') + 1]! >>> 16).toBe(PALETTE_INDICES.inkBase);
	expect(updatedRow[prefix + updated.lastIndexOf(';')]! >>> 16).toBe(PALETTE_INDICES.tertiaryBase);
	expect(updatedRow[prefix + updated.indexOf('@favorite')]! >>> 16).toBe(PALETTE_INDICES.inkBase);
	expect(updatedRow[prefix + updated.indexOf('@favorite') + 1]! >>> 16).toBe(PALETTE_INDICES.tertiaryBase);
});

it('refreshes text and reserved rows after source edits and late layout contributions', () => {
	const test = setup();
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	contribution.update(test.block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
	const before = test.render();
	expect(before).toHaveLength(5);
	expect(before.slice(2, 4)).toEqual([[], []]);
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: test.block, code: ['module audio', 'int value 1', 'moduleEnd'] },
	]);
	const after = test.render();
	expect(after).toHaveLength(5);
	expect(after[1].at(-1)! & 0xffff).toBe('1'.charCodeAt(0));
	expect(after).not.toEqual(before);
});

it('draws contributed rows before notifying other layout listeners', () => {
	const test = setup();
	const completed: ReturnType<typeof test.render>[] = [];
	test.events.on('codeBlockLayoutsChanged', () => completed.push(test.render()));
	const contribution = test.store.layout.createContribution();
	contribution.update(test.block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
	expect(completed).toHaveLength(1);
	expect(completed[0]).toHaveLength(5);
	expect(test.render()[0]).toBe(completed[0][0]);
});

it('uses completed layouts after grid changes', () => {
	const test = setup();
	const completed: ReturnType<typeof test.render>[] = [];
	test.events.on('codeBlockLayoutsChanged', () => completed.push(test.render()));
	test.events.dispatch('gridSizeChanged');
	expect(completed).toHaveLength(1);
	expect(test.render()[0]).toBe(completed[0][0]);
});

it('retains prepared cells during info and dragging updates', () => {
	const test = setup();
	const before = test.render();
	test.store.set('info.graphics', { fps: 60 });
	test.store.set('project.draggedCodeBlock', test.block);
	expect(test.render()[0]).toBe(before[0]);
});

it('refreshes only the completed blocks and retains prepared text for unrelated blocks', () => {
	const test = setup();
	const env = test.state.project.activeLevel.blocks.find(block => block.name === 'env')!;
	const envRows = test.render(env);
	const before = test.render();
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	contribution.update(env, { gaps: [{ sourceLineIndex: 0, heightInRows: 2 }] });
	const after = test.render(env);
	expect(after).toHaveLength(envRows.length + 2);
	expect(after[0]).not.toBe(envRows[0]);
	expect(test.render()[0]).toBe(before[0]);
});

it('does not inspect a block whose source replacement has not completed', () => {
	const test = setup();
	const env = test.state.project.activeLevel.blocks.find(block => block.name === 'env')!;
	const original = env.code;
	const before = test.render(env);
	// Another block can complete while generated source is being replaced in this block.
	env.code = ['constants env', 'constantsEnd'];
	try {
		expect(() =>
			test.events.dispatch('codeBlockLayoutsChanged', {
				level: test.state.project.activeLevel,
				codeBlocks: [test.block],
			})
		).not.toThrow();
		expect(test.render(env)[0]).toBe(before[0]);
	} finally {
		env.code = original;
	}
});

it('refreshes folded placeholder rows from completed layouts', () => {
	const test = setup();
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: test.block, code: ['module audio', '; @hide', 'int value 1', 'moduleEnd'] },
	]);
	const rows = test.render();
	expect(test.block.displayModel.lines.at(-1)).toEqual({ sourceLineIndex: 1, text: '...', isPlaceholder: true });
	expect(rows).toHaveLength(test.block.displayModel.lines.length);
});

it('refreshes visible text when entering and leaving project groups', () => {
	const test = setup();
	test.events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [
				{
					...EMPTY_DEFAULT_PROJECT,
					type: 'group',
					id: 0,
					name: 'audio',
					code: ['group audio', 'groupEnd'],
					entry: 'main',
					exposures: [],
					execution: [
						{ type: 'module', id: 1, entry: 'main', code: ['module child', 'if', 'int value 2', 'ifEnd', 'moduleEnd'] },
					],
				},
			],
		},
	});
	const group = test.state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
	const before = test.render(group);
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	const child = test.state.project.activeLevel.blocks.find(block => block.name === 'child')!;
	expect(test.render(child)[2].at(-1)! & 0xffff).toBe('2'.charCodeAt(0));
	expect(test.drawFills).toHaveBeenCalledOnce();
	test.events.dispatch('goToParentProjectGroup');
	expect(test.render(group)).toEqual(before);
	expect(test.drawFills).not.toHaveBeenCalled();
});

it('isolates prepared text and highlights between editors and unregisters drawing on disposal', () => {
	const first = setup(['module audio', 'if', 'push 1', 'ifEnd', 'moduleEnd']);
	const second = setup(['module audio', 'if', 'push 9', 'push 2', 'ifEnd', 'moduleEnd']);
	expect(first.render()[2]).not.toEqual(second.render()[2]);
	expect(first.drawFills.mock.calls[0]?.[4]).toBe(16);
	expect(second.drawFills.mock.calls[0]?.[4]).toBe(32);
	const listeners = second.emitter.listenerCount('codeBlockLayoutsChanged');
	cleanups.pop()!();
	expect(second.emitter.listenerCount('codeBlockLayoutsChanged')).toBeLessThan(listeners);
	expect(second.render()).toEqual([]);
	expect(second.drawFills).not.toHaveBeenCalled();
	expect(first.render()).toHaveLength(5);
	expect(first.drawFills).toHaveBeenCalledOnce();
});

it('draws contributed text backgrounds above nested shading and below selection and text', () => {
	const test = setup(['module audio', 'if', 'push 1', 'ifEnd', 'moduleEnd']);
	test.store.set('project.activeLevel.selectedBlock', test.block);
	const unregister = test.renderRegistry.registerCodeBlockTextBackgroundDrawer(({ draw, codeBlock }) => {
		draw.drawFill(0, 32, PALETTE_INDICES.secondarySoft, codeBlock.width, 16);
	});
	test.render();
	expect(test.drawFills.mock.calls.map(([, , color]) => color)).toEqual([
		PALETTE_INDICES.surfaceRaised1,
		PALETTE_INDICES.secondarySoft,
		PALETTE_INDICES.primarySoft,
	]);
	expect(test.drawFills.mock.invocationCallOrder.at(-1)!).toBeLessThan(test.drawRows.mock.invocationCallOrder[0]);
	unregister();
	test.render();
	expect(test.drawFills.mock.calls.map(([, , color]) => color)).toEqual([
		PALETTE_INDICES.surfaceRaised1,
		PALETTE_INDICES.primarySoft,
	]);
});
