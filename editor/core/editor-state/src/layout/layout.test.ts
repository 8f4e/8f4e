import { EventEmitter } from 'node:events';
import { parseProjectSource } from '@8f4e/compiler';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { CodeBlockLayoutContribution } from '@8f4e/editor-state-types';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import initState, { applyCodeBlockSourceEdits, serializeToProject, setGridSize, setSourceCaret } from '../index';
import * as widthMeasurement from './getSourceGridWidth';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	events.dispatch('enterEditMode');
	cleanups.push(store.dispose);
	events.dispatch('loadProject', {
		project: parseProjectSource('8f4e/v1\nentry main\nmodule audio\n; space\nmoduleEnd\nentryEnd'),
	});
	events.dispatch('enterEditMode');
	const state = store.getState();
	const block = state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
	return { store, state, block, events, layout: store.layout };
}

describe('independent layout contributions', () => {
	it('navigates an expanded hidden block using its settled rows and contributed gaps', () => {
		const { store, state, block, layout, events } = setup();
		store.set('project.activeLevel.selectedBlock', block);
		applyCodeBlockSourceEdits(store, [
			{
				codeBlock: block,
				code: ['module audio', '; @hide', '; content', 'moduleEnd'],
			},
		]);
		const contribution = layout.createContribution();
		contribution.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		setSourceCaret(store, 1, 0);
		const displayModel = block.displayModel;
		events.dispatch('navigateCodeBlock', { direction: 'down' });
		expect(block.focus).toMatchObject({ kind: 'source', row: 3, y: 5 * state.viewport.hGrid });
		events.dispatch('navigateCodeBlock', { direction: 'up' });
		expect(block.focus).toMatchObject({ kind: 'source', row: 0, y: 0 });
		expect(block.displayModel).toBe(displayModel);
		contribution.dispose();
	});

	it('moves the cursor through settled display gaps without rebuilding layout or publishing layout events', () => {
		const { store, state, block, layout, events } = setup();
		store.set('project.activeLevel.selectedBlock', block);
		const contribution = layout.createContribution();
		contribution.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		const onLayout = vi.fn();
		const unsubscribe = layout.subscribe({ settled: onLayout });
		const onCompleted = vi.fn();
		events.on('codeBlockLayoutsChanged', onCompleted);
		onLayout.mockClear();
		const displayModel = block.displayModel;
		const height = block.height;
		const revision = state.compilerInputRevision;

		setSourceCaret(store, 2, 1);
		expect(block.focus).toEqual({ kind: 'source', row: 2, col: 1, y: 4 * state.viewport.hGrid });
		events.dispatch('codeBlockPointerDown', {
			codeBlock: block,
			relativeX: 40,
			relativeY: state.viewport.hGrid,
		});
		expect(block.focus).toMatchObject({ kind: 'source', row: 1, y: state.viewport.hGrid });
		expect(block.displayModel).toBe(displayModel);
		expect(block.height).toBe(height);
		expect(state.compilerInputRevision).toBe(revision);
		expect(onLayout).not.toHaveBeenCalled();
		expect(onCompleted).not.toHaveBeenCalled();
		unsubscribe();
		contribution.dispose();
	});

	it('keeps info updates independent of block layout and compiler inputs', () => {
		const { store, state, layout } = setup();
		const onLayout = vi.fn();
		const onCompilerInput = vi.fn();
		const unsubscribe = layout.subscribe({ settled: onLayout });
		store.subscribe('compilerInputRevision', onCompilerInput);
		onLayout.mockClear();

		store.set('info.graphics', { fps: 60 });
		store.set('info.graphics', { fps: 30, timeToRenderMs: 12 });

		expect(state.info.graphics).toEqual({ fps: 30, timeToRenderMs: 12 });
		expect(onLayout).not.toHaveBeenCalled();
		expect(onCompilerInput).not.toHaveBeenCalled();
		unsubscribe();
	});

	it('recalculates added, updated, removed, and disposed requests without source edits or compilation', () => {
		const { store, state, block, layout } = setup();
		store.set('project.activeLevel.selectedBlock', block);
		const source = serializeToProject(state);
		const revision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;
		const height = block.height;
		const width = block.width;
		const first = layout.createContribution();
		const second = layout.createContribution();
		first.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 3 }], minGridWidth: 40 });
		second.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }], minGridWidth: 30 });
		expect(block.gaps.map(gap => [gap.startGridRow, gap.heightInRows])).toEqual([
			[2, 3],
			[5, 2],
		]);
		expect(first.getGap(block, 0)).toBe(block.gaps[0]);
		expect(second.getGap(block, 0)).toBe(block.gaps[1]);
		expect(block.width).toBe(40 * state.viewport.vGrid);
		expect(block.height).toBe(height + 5 * state.viewport.hGrid);
		first.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 1 }] });
		expect(block.gaps.map(gap => [gap.startGridRow, gap.heightInRows])).toEqual([
			[2, 1],
			[3, 2],
		]);
		expect(second.getGap(block, 0)?.startGridRow).toBe(3);
		expect(block.width).toBe(30 * state.viewport.vGrid);
		first.remove(block);
		expect(block.gaps.find(gap => gap.displayRow === 1)?.heightInRows).toBe(2);
		expect(first.getGap(block, 0)).toBeUndefined();
		expect(second.getGap(block, 0)?.startGridRow).toBe(2);
		second.dispose();
		first.dispose();
		expect(block.gaps.length).toBe(0);
		expect(block.height).toBe(height);
		expect(block.width).toBe(width);
		expect(serializeToProject(state)).toEqual(source);
		expect(state.project.activeLevel.selectedBlock).toBe(block);
		expect(state.projectChange.revision).toBe(revision);
		expect(state.compilerInputRevision).toBe(compilerRevision);
	});

	it('requires immutable published contributions and gap requests', () => {
		const check = (value: CodeBlockLayoutContribution) => {
			// @ts-expect-error Publish a replacement to change the width.
			value.minGridWidth = 48;
			// @ts-expect-error The backing gap array cannot be replaced.
			value.gaps = [];
			// @ts-expect-error The backing gap array cannot be extended.
			value.gaps.push({ sourceLineIndex: 1, heightInRows: 2 });
			// @ts-expect-error The gap records cannot be modified.
			value.gaps[0].heightInRows = 2;
		};
		expectTypeOf(check).toBeFunction();
	});

	it('applies default and contributed minimum widths to source geometry', () => {
		const { store, state, block, layout } = setup();
		const { vGrid } = state.viewport;
		const contribution = layout.createContribution();
		cleanups.push(contribution.dispose);
		expect(block.width).toBe(32 * vGrid);
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: block, code: ['module audio', `; ${'x'.repeat(48)}`, 'moduleEnd'] },
		]);
		expect(block.width).toBe(56 * vGrid);
		contribution.update(block, { gaps: [], minGridWidth: 40 });
		expect(block.width).toBe(56 * vGrid);
		contribution.update(block, { gaps: [], minGridWidth: 64 });
		expect(block.width).toBe(64 * vGrid);
		contribution.remove(block);
		expect(block.width).toBe(56 * vGrid);
	});

	it('settles changing requests before preparing final geometry exactly once per affected block', () => {
		const { store, state, block, layout } = setup();
		const contribution = layout.createContribution();
		const calculated = vi.fn();
		const unsubscribe = layout.subscribe({
			request: ({ codeBlock }) => {
				if (codeBlock !== block) return;
				const rows = codeBlock.code.includes('; space') ? 2 : 0;
				contribution.update(codeBlock, { gaps: rows ? [{ sourceLineIndex: 1, heightInRows: rows }] : [] });
			},
			settled: ({ codeBlock }) => {
				if (codeBlock === block) calculated(codeBlock.height, contribution.getGap(block, 0)?.heightInRows ?? 0);
			},
		});
		expect(calculated).toHaveBeenCalledExactlyOnceWith(block.height, 2);
		const calls = calculated.mock.calls.length;
		contribution.update(block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		expect(calculated).toHaveBeenCalledTimes(calls);
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module audio', 'moduleEnd'] }]);
		expect(block.gaps.length).toBe(0);
		expect(calculated).toHaveBeenCalledTimes(calls + 1);
		expect(calculated).toHaveBeenLastCalledWith(block.height, 0);
		const revision = state.projectChange.revision;
		unsubscribe();
		contribution.dispose();
		expect(state.projectChange.revision).toBe(revision);
	});

	it('reuses source geometry through settlement rounds and prepares it again on a source edit', () => {
		const { store, state, block, layout } = setup();
		const contribution = layout.createContribution();
		const measure = vi.spyOn(widthMeasurement, 'getSourceGridWidth');
		cleanups.push(() => measure.mockRestore());
		const rounds: { displayModel: typeof block.displayModel; width: number; height: number }[] = [];
		const settled = vi.fn();
		const unsubscribe = layout.subscribe({
			request: ({ codeBlock }) => {
				if (codeBlock !== block) return;
				rounds.push({ displayModel: block.displayModel, width: block.width, height: block.height });
				const hasSpace = block.code.includes('; space');
				contribution.update(block, {
					minGridWidth: hasSpace ? 48 : 10,
					gaps: hasSpace ? [{ sourceLineIndex: 1, heightInRows: 2 }] : [],
				});
			},
			settled: ({ codeBlock }) => {
				if (codeBlock === block) settled();
			},
		});
		cleanups.push(contribution.dispose, unsubscribe);
		const { vGrid, hGrid } = state.viewport;
		const initialModel = block.displayModel;
		expect(rounds).toHaveLength(2);
		expect(rounds[0].displayModel).toBe(initialModel);
		expect(rounds[1].displayModel).toBe(initialModel);
		expect(rounds.map(({ width, height }) => [width, height])).toEqual([
			[32 * vGrid, 3 * hGrid],
			[48 * vGrid, 5 * hGrid],
		]);
		expect(measure.mock.calls.filter(([code]) => code === block.code)).toHaveLength(1);
		expect(settled).toHaveBeenCalledOnce();

		rounds.length = 0;
		measure.mockClear();
		settled.mockClear();
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module audio', 'moduleEnd'] }]);
		expect(rounds).toHaveLength(2);
		expect(block.displayModel).not.toBe(initialModel);
		expect(rounds[0].displayModel).toBe(block.displayModel);
		expect(rounds[1].displayModel).toBe(block.displayModel);
		expect(rounds.map(({ width, height }) => [width, height])).toEqual([
			[48 * vGrid, 4 * hGrid],
			[18 * vGrid, 2 * hGrid],
		]);
		expect(measure.mock.calls.filter(([code]) => code === block.code)).toHaveLength(1);
		expect(settled).toHaveBeenCalledOnce();
	});

	it('resolves gaps by contribution and original request index across folding and rebuilding', () => {
		const { store, block, layout } = setup();
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: block, code: ['module audio', '; @hide', '; content', 'moduleEnd'] },
		]);
		store.set('project.activeLevel.selectedBlock', undefined);
		const first = layout.createContribution();
		const second = layout.createContribution({ order: -1 });
		cleanups.push(first.dispose, second.dispose);
		first.update(block, {
			gaps: [
				{ sourceLineIndex: 2, heightInRows: 2 },
				{ sourceLineIndex: 0, heightInRows: 1 },
			],
		});
		second.update(block, { gaps: [{ sourceLineIndex: 0, heightInRows: 3 }] });
		expect(first.getGap(block, 0)).toBeUndefined();
		expect(first.getGap(block, 1)).toBe(block.gaps[1]);
		expect(second.getGap(block, 0)).toBe(block.gaps[0]);
		const oldGap = first.getGap(block, 1);

		store.set('project.activeLevel.selectedBlock', block);
		expect(first.getGap(block, 0)).toBe(block.gaps[2]);
		expect(first.getGap(block, 1)).toBe(block.gaps[1]);
		expect(first.getGap(block, 1)).not.toBe(oldGap);
		store.set('project.activeLevel.selectedBlock', undefined);
		expect(first.getGap(block, 0)).toBeUndefined();
		second.dispose();
		expect(second.getGap(block, 0)).toBeUndefined();
		expect(first.getGap(block, 1)).toBe(block.gaps[0]);
	});

	it('preserves plugin-owned focus handles across request reordering and publishes replacements at the same geometry', () => {
		const { block, layout } = setup();
		const contribution = layout.createContribution();
		const first = Symbol('first');
		const second = Symbol('second');
		const replacement = Symbol('replacement');
		const request = (focusTarget: symbol) => ({ sourceLineIndex: 1, heightInRows: 2, focusTarget });
		contribution.update(block, { gaps: [request(first), request(second)] });
		const seen = vi.fn();
		const unsubscribe = layout.subscribe({
			settled: ({ codeBlock }) => {
				if (codeBlock === block) seen(codeBlock.gaps.map(gap => gap.focusTarget));
			},
		});
		expect(seen).toHaveBeenCalledExactlyOnceWith([first, second]);
		seen.mockClear();
		contribution.update(block, { gaps: [request(second)] });
		expect(contribution.getGap(block, 0)).toMatchObject({ focusTarget: second, startGridRow: 2 });
		expect(seen).toHaveBeenCalledExactlyOnceWith([second]);
		seen.mockClear();
		expect(contribution.update(block, { gaps: [request(replacement)] })).toBe(true);
		expect(seen).toHaveBeenCalledExactlyOnceWith([replacement]);
		expect(contribution.update(block, { gaps: [request(replacement)] })).toBe(false);
		expect(seen).toHaveBeenCalledOnce();
		unsubscribe();
		contribution.dispose();
	});

	it('updates geometry after font changes and keeps editors independent', () => {
		const first = setup();
		const second = setup();
		const contribution = first.layout.createContribution();
		contribution.update(first.block, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		expect(second.block.gaps.length).toBe(0);
		const onLayout = vi.fn();
		const unsubscribe = first.layout.subscribe({ settled: onLayout });
		first.state.viewport.hGrid = 24;
		first.events.dispatch('gridSizeChanged');
		expect(first.block.height).toBe(5 * 24);
		expect(onLayout).toHaveBeenCalledWith({ codeBlock: first.block, state: first.state });
		unsubscribe();
		contribution.dispose();
	});
});
