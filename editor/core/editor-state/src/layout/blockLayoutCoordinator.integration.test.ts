import { EventEmitter } from 'node:events';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { CodeBlockLayoutsChangedEvent, State } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, expect, it, vi } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { applyCodeBlockSourceEdits, deleteCodeBlocks, insertCodeBlocks, setGridSize } from '../index';
import updateViewport from '../viewport/updateViewport';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(onCompleted: (event: CodeBlockLayoutsChangedEvent) => void = () => {}) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	// Register before core: completed geometry must not depend on subscription order.
	events.on('codeBlockLayoutsChanged', onCompleted);
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	cleanups.push(store.dispose);
	events.dispatch('resize', { canvasWidth: 1024, canvasHeight: 768 });
	const load = (source: string) => events.dispatch('loadProject', { project: parseProjectSource(source) });
	return { store, state: store.getState(), events, load };
}

it('finishes world-space layout before notifying observers, including late contribution and source updates', () => {
	let state: State;
	let notifications = 0;
	const test = setup(({ level, codeBlocks }) => {
		for (const block of codeBlocks) {
			if (block.name !== 'world') continue;
			notifications++;
			expect(level).toBe(state.project.activeLevel);
			expect(block.x).toBe(2 * state.viewport.vGrid);
			expect(block.y).toBe(3 * state.viewport.hGrid);
		}
	});
	state = test.state;
	test.load('8f4e/v1\nnote world\n; @pos 2 3\ncontent\nnoteEnd');
	const block = state.project.activeLevel.blocks.find(block => block.name === 'world')!;
	const contribution = test.store.layout.createContribution();
	const unsubscribe = test.store.layout.subscribe({
		request: ({ codeBlock }) => {
			if (codeBlock === block) {
				contribution.update(block, {
					minGridWidth: 48,
					gaps: [{ sourceLineIndex: 2, heightInRows: 2 }],
				});
			}
		},
	});
	cleanups.push(contribution.dispose, unsubscribe);
	expect(block.width).toBe(48 * state.viewport.vGrid);
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: block, code: [...block.code.slice(0, -1), 'another line', 'noteEnd'] },
	]);
	expect(notifications).toBeGreaterThanOrEqual(3);
});

it('keeps group ownership and world-space layout across navigation and renaming', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load(`8f4e/v1
note root
; @pos 2 3
root content
noteEnd
entry main
group child
note nested
; @pos 1 2
nested content
noteEnd
note sibling
noteEnd
groupEnd
entryEnd`);
	const root = test.state.project.activeLevel;
	const rootBlock = root.blocks.find(block => block.name === 'root')!;
	const group = root.blocks.find(block => block.childLevel)!;
	const child = group.childLevel!;
	const nested = child.blocks[0];
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	updateViewport(test.state, 160, 320, test.events);
	test.events.dispatch('goToRootProjectGroup');
	const rootPosition = { x: rootBlock.x, y: rootBlock.y };
	const entryBounds = test.state.project.entryBounds;
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	completed.length = 0;
	contribution.update(nested, { minGridWidth: 48, gaps: [] });
	expect(completed).toEqual([{ level: child, codeBlocks: [nested] }]);
	const { vGrid, hGrid } = test.state.viewport;
	expect(nested).toMatchObject({ x: vGrid, y: 2 * hGrid, width: 48 * vGrid });
	expect(rootBlock).toMatchObject(rootPosition);
	expect(test.state.project.entryBounds).toBe(entryBounds);
	applyCodeBlockSourceEdits(test.store, [{ codeBlock: group, code: ['group renamed', 'groupEnd'] }]);
	expect(child.path).toBe('renamed');
	expect(nested.projectPath).toBe('renamed');
	completed.length = 0;
	contribution.update(nested, { minGridWidth: 49, gaps: [] });
	expect(completed).toEqual([{ level: child, codeBlocks: [nested] }]);
	completed.length = 0;
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: nested, code: ['note nested', '; @pos 3 4', 'nested content', 'noteEnd'] },
	]);
	expect(nested).toMatchObject({ x: 3 * vGrid, y: 4 * hGrid });
	expect(completed).toEqual([{ level: child, codeBlocks: [nested] }]);
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	expect(test.state.viewport).toMatchObject({ x: 160, y: 320 });
	expect(completed.at(-1)?.level).toBe(child);
});

it('registers pasted nested blocks and drops ownership when their group is deleted', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load('8f4e/v1');
	test.events.dispatch('enterEditMode');
	insertCodeBlocks(test.store, {
		x: 0,
		y: 0,
		blocks: [
			{
				code: ['group pasted', 'groupEnd'],
				gridCoordinates: { x: 0, y: 0 },
				childLevel: {
					entries: [],
					blocks: [
						{ code: ['note nested', '; @hide', 'noteEnd'], gridCoordinates: { x: 0, y: 0 } },
						{ code: ['note ordinary', 'noteEnd'], gridCoordinates: { x: 2, y: 0 } },
					],
				},
			},
		],
	});
	const group = test.state.project.activeLevel.blocks.find(block => block.childLevel)!;
	const child = group.childLevel!;
	const nested = child.blocks.find(block => block.name === 'nested')!;
	expect(nested.hideAfterSourceLineIndex).toBe(2);
	const directives = nested.parsedDirectives;
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	test.events.dispatch('goToRootProjectGroup');
	expect(nested.parsedDirectives).toBe(directives);
	expect(nested.hideAfterSourceLineIndex).toBe(2);
	const contribution = test.store.layout.createContribution();
	cleanups.push(contribution.dispose);
	completed.length = 0;
	contribution.update(nested, { minGridWidth: 48, gaps: [] });
	expect(completed).toEqual([{ level: child, codeBlocks: [nested] }]);
	deleteCodeBlocks(test.store, [group]);
	completed.length = 0;
	contribution.remove(nested);
	expect(completed).toEqual([]);
	expect(nested.parsedDirectives).toBe(directives);
	expect(nested.hideAfterSourceLineIndex).toBe(2);
});

it('resolves source configuration for actual edits and membership changes, not group navigation', () => {
	const test = setup();
	const validate = vi.fn(() => undefined);
	test.store.registerConfigSchemas({
		test: {
			root: 'test',
			schema: {
				type: 'object',
				properties: { root: { type: 'string' }, child: { type: 'string' } },
			},
			validateValue: validate,
		},
	});
	test.load(`8f4e/v1
note configuration
; @config test.root enabled
noteEnd
entry main
group child
groupEnd
entryEnd`);
	expect(test.state.editorConfig.test).toEqual({ root: 'enabled' });
	expect(validate).toHaveBeenCalled();
	validate.mockClear();
	const group = test.state.project.activeLevel.blocks.find(block => block.childLevel)!;
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	test.events.dispatch('goToRootProjectGroup');
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	expect(validate).not.toHaveBeenCalled();

	test.events.dispatch('enterEditMode');
	const [block] = insertCodeBlocks(test.store, {
		x: 0,
		y: 0,
		blocks: [
			{ code: ['note configuration', '; @config test.child inserted', 'noteEnd'], gridCoordinates: { x: 0, y: 0 } },
		],
	});
	expect(test.state.editorConfig.test).toEqual({ root: 'enabled', child: 'inserted' });
	expect(validate).toHaveBeenCalled();
	validate.mockClear();
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: block, code: ['note configuration', '; @config test.child edited', 'noteEnd'] },
	]);
	expect(test.state.editorConfig.test).toEqual({ root: 'enabled', child: 'edited' });
	expect(validate).toHaveBeenCalled();
	validate.mockClear();
	deleteCodeBlocks(test.store, [block]);
	expect(test.state.editorConfig.test).toEqual({ root: 'enabled' });
	expect(validate).toHaveBeenCalled();
});

it('announces an empty group when navigation replaces the visible project slice', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load('8f4e/v1\nentry main\ngroup empty\ngroupEnd\nentryEnd');
	const group = test.state.project.activeLevel.blocks.find(block => block.childLevel)!;
	completed.length = 0;
	test.events.dispatch('openProjectGroup', { codeBlock: group });
	expect(completed).toContainEqual({ level: group.childLevel, codeBlocks: [] });
});

it('settles dependent contributions across groups before publishing separate completion batches', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load(
		'8f4e/v1\nnote first\nroot content\nnoteEnd\nentry main\ngroup child\nnote second\nchild content\nnoteEnd\ngroupEnd\nentryEnd'
	);
	const root = test.state.project.activeLevel;
	const first = root.blocks.find(block => block.name === 'first')!;
	const child = root.blocks.find(block => block.childLevel)!.childLevel!;
	const second = child.blocks[0];
	const contribution = test.store.layout.createContribution();
	const dependent = test.store.layout.createContribution();
	let updateDependent = false;
	const unsubscribe = test.store.layout.subscribe({
		request: ({ codeBlock }) => {
			if (updateDependent && codeBlock === first) {
				dependent.update(second, { minGridWidth: 48, gaps: [] });
			}
		},
	});
	cleanups.push(contribution.dispose, dependent.dispose, unsubscribe);
	completed.length = 0;
	updateDependent = true;
	contribution.update(first, { minGridWidth: 40, gaps: [] });
	expect(completed).toEqual([
		{ level: root, codeBlocks: [first] },
		{ level: child, codeBlocks: [second] },
	]);
	expect(second.width).toBe(48 * test.state.viewport.vGrid);
});

it('keeps blocks in world coordinates when the viewport pans or resizes', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load('8f4e/v1\nnote world\n; @pos 2 3\ncontent\nnoteEnd');
	const block = test.state.project.activeLevel.blocks.find(block => block.name === 'world')!;
	const { vGrid, hGrid } = test.state.viewport;
	expect(block).toMatchObject({ x: 2 * vGrid, y: 3 * hGrid });
	completed.length = 0;
	updateViewport(test.state, 163, 325, test.events);
	test.events.dispatch('resize', { canvasWidth: 435, canvasHeight: 217 });
	expect(block).toMatchObject({ x: 2 * vGrid, y: 3 * hGrid });
	expect(completed).toEqual([]);
});

it('drains a tail-requeued block after queued siblings and before the next level, emitting completion once', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load(`8f4e/v1
note first
first content
noteEnd
note second
second content
noteEnd
entry main
group child
note nested
nested content
noteEnd
groupEnd
entryEnd`);
	const root = test.state.project.activeLevel;
	const first = root.blocks.find(block => block.name === 'first')!;
	const second = root.blocks.find(block => block.name === 'second')!;
	const child = root.blocks.find(block => block.childLevel)!.childLevel!;
	const nested = child.blocks[0];
	const contribution = test.store.layout.createContribution();
	const published: string[] = [];
	let requeued = false;
	let active = false;
	const unsubscribe = test.store.layout.subscribe({
		request: ({ codeBlock }) => {
			if (!active) return;
			published.push(codeBlock.name);
			if (!requeued && codeBlock === first) {
				requeued = true;
				contribution.update(first, { minGridWidth: 50, gaps: [] });
			}
		},
	});
	cleanups.push(contribution.dispose, unsubscribe);
	completed.length = 0;
	active = true;
	applyCodeBlockSourceEdits(test.store, [
		{ codeBlock: first, code: ['note first', 'first updated', 'noteEnd'] },
		{ codeBlock: second, code: ['note second', 'second updated', 'noteEnd'] },
		{ codeBlock: nested, code: ['note nested', 'nested updated', 'noteEnd'] },
	]);
	expect(published).toEqual(['first', 'second', 'first', 'nested']);
	expect(completed).toEqual([
		{ level: root, codeBlocks: [first, second] },
		{ level: child, codeBlocks: [nested] },
	]);
	expect(first.width).toBe(50 * test.state.viewport.vGrid);
});

it('stops draining the old level set when publication clears or replaces pending work', () => {
	const completed: CodeBlockLayoutsChangedEvent[] = [];
	const test = setup(event => completed.push(event));
	test.load(`8f4e/v1
note first
first content
noteEnd
note second
second content
noteEnd`);
	const root = test.state.project.activeLevel;
	const first = root.blocks.find(block => block.name === 'first')!;
	const second = root.blocks.find(block => block.name === 'second')!;
	const contribution = test.store.layout.createContribution();
	const published: string[] = [];
	let replaced = false;
	let active = false;
	const unsubscribe = test.store.layout.subscribe({
		request: ({ codeBlock }) => {
			if (!active) return;
			published.push(codeBlock.name);
			if (!replaced && codeBlock === first) {
				replaced = true;
				test.load('8f4e/v1\nnote fresh\nfresh content\nnoteEnd');
			}
		},
	});
	cleanups.push(contribution.dispose, unsubscribe);
	completed.length = 0;
	active = true;
	setGridSize(test.state, test.events, { vGrid: 12, hGrid: 24 });
	expect(published).toEqual(['env', 'first', 'fresh', 'env']);
	expect(completed.some(event => event.codeBlocks.includes(second))).toBe(false);
});
