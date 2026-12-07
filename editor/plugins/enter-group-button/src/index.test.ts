import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';
import {
	dispatchFocusedGapKeyDown,
	setGridSize,
	setSourceCaret,
	tryEnterGapFocus,
	updateViewport,
} from '@8f4e/editor-state';
import type { CodeBlockPointerDownEvent, EditorCodeBlock, InternalPointerEvent } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { textToGlyphIds } from '@8f4e/web-ui';
import { expect, it, onTestFinished, vi } from 'vitest';
import { enterGroupButtonPlugin } from './index';

const source = `8f4e/v1
constants env
; @pos 100 100
constantsEnd
entry main
group outer
; @pos 4 3
; @hide
entry main
group inner
; @pos 4 3
entry main
module child
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
module ordinary
; @pos 40 3
moduleEnd
entryEnd`;

function setup() {
	const { store, state, events, dispatchAsync, renderRegistry, install, dispose } = createPluginTestHarness();
	onTestFinished(dispose);
	events.dispatch('loadProject', { project: parseProjectSource(source) });
	const root = state.project.activeLevel;
	const block = root.blocks.find(block => block.name === 'outer')!;
	const ordinary = root.blocks.find(block => block.name === 'ordinary')!;
	const height = block.height;
	const uninstall = install(enterGroupButtonPlugin);
	const draw = createDrawContextMock();
	const memoryViews = createTestMemoryViews();
	const openGroup = vi.fn();
	events.on('openProjectGroup', openGroup);
	const render = (codeBlock = block) => {
		draw.clear();
		renderRegistry.drawCodeBlock({ state, codeBlock, draw, memoryViews });
	};
	const pointer = (
		codeBlock: EditorCodeBlock,
		overrides: Partial<InternalPointerEvent> = {}
	): InternalPointerEvent => ({
		x: codeBlock.x - state.viewport.x + codeBlock.width / 2,
		y: codeBlock.y - state.viewport.y + 1.5 * state.viewport.hGrid,
		buttons: 1,
		movementX: 0,
		movementY: 0,
		altKey: false,
		stopPropagation: false,
		canvasWidth: state.viewport.width,
		canvasHeight: state.viewport.height,
		...overrides,
	});
	const press = (codeBlock = block, overrides: Partial<InternalPointerEvent> = {}) => {
		const { x, y, buttons } = pointer(codeBlock, overrides);
		const event: CodeBlockPointerDownEvent = {
			x,
			y,
			buttons,
			codeBlock,
			relativeX: x - codeBlock.x + state.viewport.x,
			relativeY: y - codeBlock.y + state.viewport.y,
			stopPropagation: false,
		};
		events.dispatch('codeBlockPointerDown', event);
		return event;
	};
	const release = (codeBlock = block, overrides: Partial<InternalPointerEvent> = {}) => {
		const event = pointer(codeBlock, { buttons: 0, ...overrides });
		events.dispatch('pointerup', event);
		return event;
	};
	const keydown = (key: string, shiftKey = false) =>
		dispatchFocusedGapKeyDown(store, events, { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey });
	return {
		store,
		state,
		events,
		dispatchAsync,
		block,
		ordinary,
		height,
		render,
		drawFill: draw.drawFill,
		drawGlyphs: draw.drawGlyphs,
		openGroup,
		press,
		release,
		pointer,
		keydown,
		uninstall,
	};
}

it('reserves two rows for a centered flat button and half-block shadow, even when folded', () => {
	const test = setup();
	const { block, state } = test;
	expect(block.displayModel.lines.at(-1)?.isPlaceholder).toBe(true);
	expect(block.gaps.find(gap => gap.displayRow === 0)?.heightInRows).toBe(2);
	expect(block.height).toBe(test.height + 2 * state.viewport.hGrid);
	test.render();
	const [x, y, , width, height] = test.drawFill.mock.calls[0];
	const { vGrid, hGrid } = state.viewport;
	expect(Math.abs(x + width / 2 - block.width / 2)).toBeLessThanOrEqual(vGrid / 2);
	expect(x % vGrid).toBe(0);
	expect(y).toBe(hGrid);
	expect(width).toBe(15 * vGrid);
	expect(height).toBe(hGrid);
	expect(test.drawFill.mock.calls).toEqual([[x, y, PALETTE_INDICES.selectionSurface, width, hGrid]]);
	expect(test.drawGlyphs.mock.calls).toEqual([
		[x + width, y, textToGlyphIds('▄'), PALETTE_INDICES.black],
		[x + vGrid, y + hGrid, textToGlyphIds('▀'.repeat(15)), PALETTE_INDICES.black],
		[x + 2 * vGrid, y, textToGlyphIds('Enter group'), PALETTE_INDICES.selectionInk],
	]);
	expect(test.ordinary.gaps.length).toBe(0);
	test.render(test.ordinary);
	expect(test.drawGlyphs).not.toHaveBeenCalled();
	expect(test.drawFill).not.toHaveBeenCalled();
});

it('uses current font geometry and remains centered after the code block width changes', () => {
	const test = setup();
	const contribution = test.store.layout.createContribution();
	onTestFinished(contribution.dispose);
	contribution.update(test.block, { gaps: [], minGridWidth: 53 });
	setGridSize(test.state, test.events, { vGrid: 7, hGrid: 14 });
	test.render();
	const [x, y, , width, height] = test.drawFill.mock.calls[0];
	expect(x + width / 2).toBe(test.block.width / 2);
	expect(x % 7).toBe(0);
	expect(y).toBe(14);
	expect(width).toBe(15 * 7);
	expect(height).toBe(14);
	expect(test.drawGlyphs).toHaveBeenCalledWith(x + width, y, textToGlyphIds('▄'), PALETTE_INDICES.black);
	expect(test.drawGlyphs).toHaveBeenCalledWith(
		x + 2 * 7,
		y,
		textToGlyphIds('Enter group'),
		PALETTE_INDICES.selectionInk
	);
});

it('softens only the shadow when switching to a light palette', () => {
	const test = setup();
	const buttonColors = () => {
		test.render();
		return [test.drawFill.mock.calls[0][2], ...test.drawGlyphs.mock.calls.map(call => call[3])];
	};
	const { selectionSurface, selectionInk, black, inkAlpha30 } = PALETTE_INDICES;
	expect(buttonColors()).toEqual([selectionSurface, black, black, selectionInk]);
	test.store.set('editorConfig.color', { canvas: '#dcd9d0', surface: '#f4f0e7', ink: '#3e4a4b' });
	expect(buttonColors()).toEqual([selectionSurface, inkAlpha30, inkAlpha30, selectionInk]);
	test.store.set('editorConfig.color', {});
	expect(buttonColors()).toEqual([selectionSurface, black, black, selectionInk]);
});

it('focuses the button from the group header and opens the group on Enter without editing source', () => {
	const test = setup();
	const { block, store, state } = test;
	const revision = state.projectChange.revision;
	store.set('project.activeLevel.selectedBlock', block);
	setSourceCaret(store, 0, 3);
	expect(test.keydown('Enter')).toBe(false);
	expect(test.openGroup).not.toHaveBeenCalled();

	const { focusTarget } = block.gaps[0];
	expect(typeof focusTarget).toBe('symbol');
	expect(tryEnterGapFocus(store, block, 'down')).toBe(true);
	setGridSize(state, test.events, { vGrid: 7, hGrid: 14 });
	expect(block.focus).toMatchObject({ kind: 'gap', focusTarget, visualColumn: 3 });
	expect(test.keydown('Enter', true)).toBe(true);
	expect(test.openGroup).not.toHaveBeenCalled();
	expect(test.keydown('Enter')).toBe(true);
	expect(test.openGroup).toHaveBeenCalledExactlyOnceWith({ codeBlock: block });
	expect(state.project.activeLevel).toBe(block.childLevel);
	expect(state.projectChange.revision).toBe(revision);
});

it.each(['ArrowUp', 'Escape'])('returns keyboard focus to the group header with %s', key => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', test.block);
	setSourceCaret(test.store, 0, 3);
	expect(tryEnterGapFocus(test.store, test.block, 'down')).toBe(true);
	expect(test.keydown(key)).toBe(true);
	expect(test.block.focus).toMatchObject({ kind: 'source', row: 0, col: 3 });
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('does not open a focused group behind a dialog', () => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', test.block);
	setSourceCaret(test.store, 0, 3);
	expect(tryEnterGapFocus(test.store, test.block, 'down')).toBe(true);
	test.events.dispatch('addDialog', { id: 'modal', title: 'Modal', text: 'Please wait', buttons: [] });
	expect(test.keydown('Enter')).toBe(true);
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('claims the button press and dispatches openProjectGroup on release inside', () => {
	const test = setup();
	updateViewport(test.state, 11, 15, test.events);
	test.render();
	const face = test.drawFill.mock.calls[0];
	const label = test.drawGlyphs.mock.calls[2];
	expect(test.press().stopPropagation).toBe(true);
	expect(test.openGroup).not.toHaveBeenCalled();
	test.render();
	expect(test.drawFill.mock.calls).toEqual([face]);
	expect(test.drawGlyphs.mock.calls).toEqual([label]);
	expect(test.release().stopPropagation).toBe(true);
	expect(test.openGroup).toHaveBeenCalledExactlyOnceWith({ codeBlock: test.block });
});

it('routes a button gesture without selecting or dragging the group block', () => {
	const test = setup();
	test.events.dispatch('enterEditMode');
	test.store.set('project.activeLevel.selectedBlock', test.ordinary);
	const { x, y } = test.block;

	const press = test.pointer(test.block);
	test.events.dispatch('pointerdown', press);
	expect(press.stopPropagation).toBe(true);
	expect(test.state.project.activeLevel.selectedBlock).toBe(test.ordinary);
	expect(test.state.project.draggedCodeBlock).toBeUndefined();

	const move = test.pointer(test.block, { movementX: 8, movementY: 4 });
	test.events.dispatch('pointermove', move);
	expect(move.stopPropagation).toBe(true);
	expect(test.block).toMatchObject({ x, y });
	expect(test.release().stopPropagation).toBe(true);
	expect(test.state.project.activeLevel).toBe(test.block.childLevel);
});

it('keeps a group button press active during a caret move in another block', () => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', test.ordinary);
	expect(test.press().stopPropagation).toBe(true);
	setSourceCaret(test.store, 0, 1);
	expect(test.release().stopPropagation).toBe(true);
	expect(test.openGroup).toHaveBeenCalledExactlyOnceWith({ codeBlock: test.block });
});

it('keeps a group button press active when other blocks are inserted or deleted', () => {
	const test = setup();
	expect(test.press().stopPropagation).toBe(true);
	expect(
		test.store.projectTransactions.apply({
			inserts: [{ targetLevel: test.state.project.activeLevel, source: { code: ['note added', 'noteEnd'] } }],
			deletes: [test.ordinary],
		}).changed
	).toBe(true);
	expect(test.release().stopPropagation).toBe(true);
	expect(test.openGroup).toHaveBeenCalledExactlyOnceWith({ codeBlock: test.block });
});

it('cancels the press when its group is deleted', () => {
	const test = setup();
	expect(test.press().stopPropagation).toBe(true);
	expect(test.store.projectTransactions.apply({ deletes: [test.block] }).changed).toBe(true);
	expect(test.release().stopPropagation).toBe(false);
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('cancels the press when switching levels even if the original group becomes visible again', () => {
	const test = setup();
	expect(test.press().stopPropagation).toBe(true);
	test.events.dispatch('openProjectGroup', { codeBlock: test.block });
	test.events.dispatch('goToParentProjectGroup');
	test.openGroup.mockClear();
	expect(test.release().stopPropagation).toBe(false);
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('ignores non-primary and outside presses, and cancels when released outside or cancelled', () => {
	const test = setup();
	expect(test.press(test.block, { buttons: 2 }).stopPropagation).toBe(false);
	test.release();
	expect(test.press(test.block, { y: test.block.y - test.state.viewport.y }).stopPropagation).toBe(false);
	test.release();
	expect(test.press().stopPropagation).toBe(true);
	const outside = test.pointer(test.block, { x: 0, y: 0 });
	test.events.dispatch('pointermove', outside);
	expect(outside.stopPropagation).toBe(true);
	expect(test.release(test.block, { x: 0, y: 0 }).stopPropagation).toBe(true);
	expect(test.openGroup).not.toHaveBeenCalled();
	test.press();
	test.events.dispatch('pointercancel', test.pointer(test.block, { buttons: 0 }));
	test.release();
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('cancels the button press when a dialog opens, even if it closes before release', () => {
	const test = setup();
	expect(test.press().stopPropagation).toBe(true);
	test.events.dispatch('addDialog', { id: 'modal', title: 'Modal', text: 'Please wait', buttons: [] });
	expect(test.state.dialogStack).toHaveLength(1);
	test.render();
	expect(test.drawGlyphs).toHaveBeenCalledTimes(3);
	test.events.dispatch('removeDialog', { id: 'modal' });
	expect(test.state.dialogStack).toHaveLength(0);
	expect(test.release().stopPropagation).toBe(false);
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('cancels the button press when a context menu opens, even if it closes before release', async () => {
	const test = setup();
	expect(test.press().stopPropagation).toBe(true);
	await test.dispatchAsync('contextmenu', test.pointer(test.block, { buttons: 2 }));
	expect(test.state.contextMenu.items.length).toBeGreaterThan(0);
	expect(test.state.contextMenu.open).toBe(true);
	test.render();
	expect(test.drawGlyphs).toHaveBeenCalledTimes(3);
	test.events.dispatch('closeContextMenu');
	expect(test.state.contextMenu.open).toBe(false);
	expect(test.release().stopPropagation).toBe(false);
	expect(test.openGroup).not.toHaveBeenCalled();
});

it('removes drawing, layout contributions, and input handlers on disposal', () => {
	const test = setup();
	test.store.set('project.activeLevel.selectedBlock', test.block);
	setSourceCaret(test.store, 0, 3);
	expect(tryEnterGapFocus(test.store, test.block, 'down')).toBe(true);
	test.press();
	test.uninstall();
	expect(test.block.focus).toMatchObject({ kind: 'source', row: 0, col: 3 });
	expect(test.block.height).toBe(test.height);
	expect(test.block.gaps.length).toBe(0);
	test.render();
	expect(test.drawGlyphs).not.toHaveBeenCalled();
	expect(test.drawFill).not.toHaveBeenCalled();
	expect(test.press().stopPropagation).toBe(false);
	test.release();
	expect(test.openGroup).not.toHaveBeenCalled();
});
