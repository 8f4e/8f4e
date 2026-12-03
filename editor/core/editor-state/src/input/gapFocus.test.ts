import { EventEmitter } from 'node:events';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { parseProjectSource } from '@8f4e/project-preparser';
import { describe, expect, it, onTestFinished } from 'vitest';
import initState, { setGridSize } from '../index';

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
	store.set('focusedGap', handle);
	return { store, state, events, block, contribution, handle, gap, load };
}

describe('gap focus lifecycle', () => {
	it('clears gap focus when the source caret moves or the selected block changes', () => {
		const { store, state, handle, block } = setup();
		store.set('project.activeLevel.selectedBlock.cursor.col', 2);
		expect(state.focusedGap).toBeUndefined();
		store.set('focusedGap', handle);
		store.set(
			'project.activeLevel.selectedBlock',
			state.project.activeLevel.blocks.find(candidate => candidate.name === 'second')
		);
		expect(state.focusedGap).toBeUndefined();
		store.set('project.activeLevel.selectedBlock', block);
		expect(state.focusedGap).toBeUndefined();
	});

	it('keeps focus when the same gap changes geometry, and clears it when the contribution removes the gap', () => {
		const { state, block, contribution, handle, gap } = setup();
		contribution.update(block, { gaps: [{ ...gap, heightInRows: 4 }] });
		expect(state.focusedGap).toBe(handle);
		contribution.remove(block);
		expect(state.focusedGap).toBeUndefined();
		contribution.update(block, { gaps: [gap] });
		expect(state.focusedGap).toBeUndefined();
	});

	it('clears gap focus on mode exit and project replacement', () => {
		const { store, state, events, handle, load } = setup();
		events.dispatch('exitToViewMode');
		expect(state.focusedGap).toBeUndefined();
		events.dispatch('enterEditMode');
		store.set('focusedGap', handle);
		load();
		expect(state.focusedGap).toBeUndefined();
	});
});
