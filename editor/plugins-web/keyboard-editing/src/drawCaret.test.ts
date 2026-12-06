import { EventEmitter } from 'node:events';
import type { EditorCodeBlock, State } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setSourceCaret } from '@8f4e/editor-state';
import { createMockCodeBlock, createMockState, getTestSourceCaret } from '@8f4e/editor-state-testing';
import createStateManager from '@8f4e/state-manager';
import { textToGlyphIds } from '@8f4e/web-ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDrawingContext } from './__tests__/drawing';
import createCaretPresentation from './drawCaret';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(state: State, block: EditorCodeBlock) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = createStateManager(state);
	const presentation = createCaretPresentation({ store, events });
	cleanups.push(store.dispose);
	cleanups.push(presentation.dispose);
	return { state, store, ...createDrawingContext(state, block), presentation, events, emitter };
}

describe('editing caret presentation', () => {
	it('prepares horizontal placement on installation', () => {
		const block = createMockCodeBlock({
			code: ['module test', 'push 1'],
			focus: { kind: 'source', row: 1, col: 2, y: 48 },
		});
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { draw, context, presentation } = setup(state, block);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenCalledWith(40, 48, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
	});

	it('hides the text caret while a gap has focus and restores it without rebuilding layout', () => {
		const block = createMockCodeBlock({
			code: ['module test', 'push 1'],
			focus: { kind: 'source', row: 1, col: 2, y: 48 },
		});
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { draw, context, presentation, store } = setup(state, block);
		const source = block.focus;
		store.set('project.activeLevel.selectedBlock.focus', {
			kind: 'gap',
			focusTarget: Symbol(),
			visualColumn: 2,
			sourceLineIndex: 1,
		});
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).not.toHaveBeenCalled();
		store.set('project.activeLevel.selectedBlock.focus', source);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenCalledOnce();
	});

	it('updates prepared placement for source, cursor, gutter, and grid changes after layout', () => {
		const block = createMockCodeBlock({
			code: ['; @tab 4 12', '\tvalue'],
			tabStopsByLine: [
				[4, 12],
				[4, 12],
			],
			lineNumberColumnWidth: 2,
			focus: { kind: 'source', row: 1, col: 2, y: 96 },
		});
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { draw, context, presentation, events } = setup(state, block);
		presentation.drawCaret(context);
		// A tab reaches column 4; the following character reaches 5, plus four gutter cells.
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(72, 96, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		state.viewport.vGrid = 12;
		getTestSourceCaret(block).y = 144;
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [block],
		});
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(108, 144, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		block.code = ['; @tab 8', '\tvalue'];
		block.tabStopsByLine = [[8], [8]];
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [block],
		});
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(156, 144, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		block.code = block.code.with(0, '; @tab 16');
		block.tabStopsByLine = [[16], [16]];
		getTestSourceCaret(block).col = 1;
		block.lineNumberColumnWidth = 3;
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [block],
		});
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(252, 144, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
	});

	it('draws repeated unchanged frames without reading source and removes preparation on disposal', () => {
		const code = ['; @tab 4', '\tvalue'];
		const block = createMockCodeBlock({
			code,
			tabStopsByLine: [[4], [4]],
			focus: { kind: 'source', row: 1, col: 2, y: 16 },
		});
		const readSource = vi.fn(() => code);
		Object.defineProperty(block, 'code', { get: readSource });
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { draw, context, presentation, events, emitter } = setup(state, block);
		expect(readSource).toHaveBeenCalled();
		readSource.mockClear();
		for (let frame = 0; frame < 5; frame++) presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenCalledTimes(5);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(64, 16, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		expect(readSource).not.toHaveBeenCalled();
		getTestSourceCaret(block).col = 3;
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [block],
		});
		expect(readSource).toHaveBeenCalled();
		readSource.mockClear();
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(72, 16, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		expect(readSource).not.toHaveBeenCalled();
		presentation.dispose();
		expect(emitter.listenerCount('codeBlockLayoutsChanged')).toBe(0);
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [block],
		});
		expect(readSource).not.toHaveBeenCalled();
	});

	it('moves the caret on cursor changes without waiting for a layout refresh', () => {
		const block = createMockCodeBlock({
			code: ['; @tab 4', '\tvalue'],
			tabStopsByLine: [[4], [4]],
			focus: { kind: 'source', row: 1, col: 1, y: 16 },
		});
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { store, draw, context, presentation } = setup(state, block);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(56, 16, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		setSourceCaret(store, 1, 2);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(64, 16, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		presentation.dispose();
		setSourceCaret(store, 1, 3);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).toHaveBeenLastCalledWith(64, 16, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
	});

	it('keeps prepared positions and disposal independent between editor instances', () => {
		const firstBlock = createMockCodeBlock({ code: ['first'], focus: { kind: 'source', row: 0, col: 1, y: 0 } });
		const secondBlock = createMockCodeBlock({ code: ['second'], focus: { kind: 'source', row: 0, col: 4, y: 32 } });
		const first = setup(
			createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: firstBlock } } }),
			firstBlock
		);
		const second = setup(
			createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: secondBlock } } }),
			secondBlock
		);
		first.presentation.drawCaret(first.context);
		expect(first.draw.drawGlyphs).toHaveBeenLastCalledWith(32, 0, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		second.presentation.drawCaret(second.context);
		expect(second.draw.drawGlyphs).toHaveBeenLastCalledWith(56, 32, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
		first.presentation.dispose();
		getTestSourceCaret(secondBlock).col = 2;
		second.events.dispatch('codeBlockLayoutsChanged', {
			level: second.state.project.activeLevel,
			codeBlocks: [secondBlock],
		});
		second.presentation.drawCaret(second.context);
		expect(second.draw.drawGlyphs).toHaveBeenLastCalledWith(40, 32, textToGlyphIds('_'), PALETTE_INDICES.inkBase);
	});

	it('does not reread the selected source after an unrelated block completes its layout', () => {
		const block = createMockCodeBlock({ code: ['selected'], focus: { kind: 'source', row: 0, col: 1, y: 0 } });
		const readSource = vi.fn(() => ['selected']);
		Object.defineProperty(block, 'code', { get: readSource });
		const state = createMockState({ editorMode: 'edit', project: { activeLevel: { selectedBlock: block } } });
		const { events } = setup(state, block);
		readSource.mockClear();
		events.dispatch('codeBlockLayoutsChanged', {
			level: state.project.activeLevel,
			codeBlocks: [createMockCodeBlock()],
		});
		expect(readSource).not.toHaveBeenCalled();
	});

	it('does not draw in view mode', () => {
		const block = createMockCodeBlock();
		const state = createMockState({ editorMode: 'view', project: { activeLevel: { selectedBlock: block } } });
		const { draw, context, presentation } = setup(state, block);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).not.toHaveBeenCalled();
	});

	it('does not draw for an unselected block', () => {
		const block = createMockCodeBlock();
		const state = createMockState({ editorMode: 'edit' });
		const { draw, context, presentation } = setup(state, block);
		presentation.drawCaret(context);
		expect(draw.drawGlyphs).not.toHaveBeenCalled();
	});
});
