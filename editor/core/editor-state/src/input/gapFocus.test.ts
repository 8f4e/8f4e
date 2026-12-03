import { EventEmitter } from 'node:events';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { FocusedGapKeyDownEvent } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { describe, expect, it, onTestFinished } from 'vitest';
import initState, { claimGapFocus, dispatchFocusedGapKeyDown, setGridSize, setSourceCaret } from '../index';

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	onTestFinished(store.dispose);
	const state = store.getState();
	setGridSize(state, events, TEST_GRID_SIZE);
	const load = () =>
		events.dispatch('loadProject', {
			project: parseProjectSource('8f4e/v1\nnote first\ncontent\nnoteEnd\nnote second\nnoteEnd'),
		});
	load();
	events.dispatch('enterEditMode');
	const block = state.project.activeLevel.blocks.find(block => block.name === 'first')!;
	store.set('project.activeLevel.selectedBlock', block);
	const contribution = store.layout.createContribution();
	const handle = Symbol('widget');
	const gap = { sourceLineIndex: 1, heightInRows: 2, focusTarget: handle };
	contribution.update(block, { gaps: [gap] });
	setSourceCaret(store, 1, 2);
	claimGapFocus(store, block, handle);
	return { store, state, events, block, contribution, handle, gap, load };
}

describe('gap focus lifecycle', () => {
	it('restores a source caret on release or selection change', () => {
		const { store, state, events, handle, block } = setup();
		expect(block.focus).toEqual({ kind: 'gap', focusTarget: handle, visualColumn: 2, sourceLineIndex: 1 });
		events.on('focusedGapKeyDown', (event: FocusedGapKeyDownEvent) => event.leaveFocus());
		dispatchFocusedGapKeyDown(store, events, {
			key: 'Escape',
			altKey: false,
			ctrlKey: false,
			metaKey: false,
			shiftKey: false,
		});
		expect(block.focus).toEqual({ kind: 'source', row: 1, col: 2, y: TEST_GRID_SIZE.hGrid });
		claimGapFocus(store, block, handle);
		store.set(
			'project.activeLevel.selectedBlock',
			state.project.activeLevel.blocks.find(candidate => candidate.name === 'second')
		);
		expect(state.project.activeLevel.selectedBlock?.focus.kind).toBe('source');
		store.set('project.activeLevel.selectedBlock', block);
		expect(block.focus).toMatchObject({ kind: 'source', row: 1, col: 2 });
	});

	it('keeps focus when the same gap changes geometry, and clears it when the contribution removes the gap', () => {
		const { block, contribution, handle, gap } = setup();
		contribution.update(block, { gaps: [{ ...gap, heightInRows: 4 }] });
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: handle });
		contribution.remove(block);
		expect(block.focus).toMatchObject({ kind: 'source', row: 1, col: 2 });
		contribution.update(block, { gaps: [gap] });
		expect(block.focus.kind).toBe('source');
	});

	it('preserves focus across mode changes until the plugin removes its focus target', () => {
		const { block, events, handle, gap, contribution } = setup();
		events.dispatch('exitToViewMode');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: handle });
		events.dispatch('enterEditMode');
		expect(block.focus).toMatchObject({ kind: 'gap', focusTarget: handle });
		contribution.update(block, { gaps: [{ sourceLineIndex: gap.sourceLineIndex, heightInRows: gap.heightInRows }] });
		expect(block.gaps).toHaveLength(1);
		expect(block.focus).toMatchObject({ kind: 'source', row: 1, col: 2 });
	});

	it('clears gap focus on project replacement', () => {
		const { block, load } = setup();
		load();
		expect(block.focus.kind).toBe('source');
	});
});
