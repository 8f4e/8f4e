import { EventEmitter } from 'node:events';
import type { EditorCodeBlock, EditorLifecycleEvents } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import createStateManager from '@8f4e/state-manager';
import { describe, expect, it, type MockInstance, vi } from 'vitest';
import { createMockCodeBlock, createMockState } from '~/__tests__/helpers/mockEditorState';
import { createMockEventDispatcherWithVitest } from '~/__tests__/helpers/mockEventDispatcher';
import initState, { insertCodeBlocks, serializeCodeBlocks, setGridSize, updateViewport } from '~/index';
import registerGroupNavigation from './groupNavigation';

describe('projectGroupNavigation', () => {
	function setupNavigation(rootCodeBlocks: EditorCodeBlock[]) {
		const state = createMockState({
			project: {
				rootLevel: { entries: [], path: '', blocks: rootCodeBlocks },
			},
			viewport: { x: 64, y: -96, width: 800, height: 600 },
		});
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		registerGroupNavigation(store, events);
		const dispatch = (name: string, payload: unknown = {}) => {
			for (const [eventName, handler] of vi.mocked(events.on).mock.calls) {
				if (eventName === name) handler(payload);
			}
		};
		return { state, store, events, dispatch };
	}

	it('restores the latest selection at each level, including an explicitly cleared selection', () => {
		const child = createMockCodeBlock({ name: 'oscillator' });
		const group = createMockCodeBlock({ name: 'Audio', childLevel: { entries: [], path: 'Audio', blocks: [child] } });
		const { state, dispatch } = setupNavigation([group]);
		state.project.activeLevel.selectedBlock = group;
		const revision = state.projectChange.revision;

		dispatch('openProjectGroup', { codeBlock: group });
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		state.project.activeLevel.selectedBlock = child;
		dispatch('goToParentProjectGroup');
		expect(state.project.activeLevel.selectedBlock).toBe(group);

		dispatch('openProjectGroup', { codeBlock: group });
		expect(state.project.activeLevel.selectedBlock).toBe(child);
		state.project.activeLevel.selectedBlock = undefined;
		dispatch('goToParentProjectGroup');
		state.project.activeLevel.selectedBlock = undefined;
		dispatch('openProjectGroup', { codeBlock: group });
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		dispatch('goToParentProjectGroup');
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		expect(state.projectChange.revision).toBe(revision);
	});

	it('does not restore a remembered block that was deleted while viewing another level', () => {
		const emitter = new EventEmitter();
		const events = {
			on: emitter.on.bind(emitter),
			off: emitter.off.bind(emitter),
			dispatch: emitter.emit.bind(emitter),
		};
		const store = initState(events, { callbacks: {} });
		try {
			events.dispatch('loadProject', {
				project: parseProjectSource('8f4e/v1\nnote removed\nnoteEnd\nentry main\ngroup Audio\ngroupEnd\nentryEnd'),
			});
			events.dispatch('enterEditMode');
			const state = store.getState();
			const { rootLevel } = state.project;
			const group = rootLevel.blocks.find(block => block.name === 'Audio')!;
			const removed = rootLevel.blocks.find(block => block.name === 'removed')!;
			store.set('project.activeLevel.selectedBlock', removed);
			events.dispatch('openProjectGroup', { codeBlock: group });
			expect(rootLevel.selectedBlock).toBe(removed);

			expect(store.projectTransactions.apply({ deletes: [removed] }).changed).toBe(true);
			expect(state.project.activeLevel).toBe(group.childLevel);
			expect(rootLevel.selectedBlock).toBeUndefined();

			events.dispatch('goToParentProjectGroup');
			expect(state.project.activeLevel).toBe(rootLevel);
			expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		} finally {
			store.dispose();
		}
	});

	it('restores the latest viewport of the parent and revisited group instead of resolving initial placement', () => {
		const group = createMockCodeBlock({
			name: 'Audio',
			x: 2000,
			childLevel: { entries: [], path: '', blocks: [createMockCodeBlock({ x: 1000 })] },
		});
		const { state, events, dispatch } = setupNavigation([group]);
		const revision = state.projectChange.revision;

		dispatch('openProjectGroup', { codeBlock: group });
		Object.assign(state.viewport, { x: -320, y: 160 });
		dispatch('goToParentProjectGroup');

		expect(state.viewport).toMatchObject({ x: 64, y: -96 });
		expect(events.dispatch).toHaveBeenLastCalledWith('viewportChanged', {
			previousX: -320,
			previousY: 160,
			x: 64,
			y: -96,
		});

		Object.assign(state.viewport, { x: 128, y: 192 });
		dispatch('openProjectGroup', { codeBlock: group });
		expect(state.viewport).toMatchObject({ x: -320, y: 160 });
		dispatch('goToParentProjectGroup');
		expect(state.viewport).toMatchObject({ x: 128, y: 192 });
		expect(state.projectChange.revision).toBe(revision);
		expect(
			vi.mocked(events.dispatch).mock.calls.filter(([name]) => name === 'resolveInitialProjectViewport')
		).toHaveLength(1);
	});

	it('keeps independent positions at each depth when jumping directly to the root', () => {
		const nestedGroup = createMockCodeBlock({ name: 'Voices', childLevel: { entries: [], path: '', blocks: [] } });
		const group = createMockCodeBlock({
			name: 'Audio',
			childLevel: { entries: [], path: '', blocks: [nestedGroup] },
		});
		const { state, dispatch } = setupNavigation([group]);

		state.project.activeLevel.selectedBlock = group;
		dispatch('openProjectGroup', { codeBlock: group });
		Object.assign(state.viewport, { x: 128, y: 256 });
		state.project.activeLevel.selectedBlock = nestedGroup;
		dispatch('openProjectGroup', { codeBlock: nestedGroup });
		Object.assign(state.viewport, { x: 512, y: -640 });
		dispatch('goToRootProjectGroup');
		expect(state.viewport).toMatchObject({ x: 64, y: -96 });
		expect(state.project.activeLevel.selectedBlock).toBe(group);

		dispatch('openProjectGroup', { codeBlock: group });
		expect(state.viewport).toMatchObject({ x: 128, y: 256 });
		expect(state.project.activeLevel.selectedBlock).toBe(nestedGroup);
		dispatch('openProjectGroup', { codeBlock: nestedGroup });
		expect(state.viewport).toMatchObject({ x: 512, y: -640 });
		dispatch('goToParentProjectGroup');
		expect(state.viewport).toMatchObject({ x: 128, y: 256 });
	});

	it('returns to the correct branch and remembers its view after copying a group with nested groups', () => {
		const emitter = new EventEmitter();
		const events = {
			on: emitter.on.bind(emitter),
			off: emitter.off.bind(emitter),
			dispatch: emitter.emit.bind(emitter),
		};
		const store = initState(events, { callbacks: {} });
		const state = store.getState();
		try {
			setGridSize(state, events, { vGrid: 8, hGrid: 16 });
			events.dispatch('loadProject', {
				project: parseProjectSource(`8f4e/v1
entry main
group audio
entry main
group voices
entry main
module oscillator
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`),
			});
			events.dispatch('enterEditMode');
			const { rootLevel } = state.project;
			const original = rootLevel.blocks.find(block => block.name === 'audio')!;
			const [copy] = insertCodeBlocks(store, {
				x: 160,
				y: 128,
				blocks: serializeCodeBlocks([original], original, state.project.longDirectiveArguments),
			});
			const originalChild = original.childLevel!.blocks.find(block => block.name === 'voices')!;
			const copiedChild = copy.childLevel!.blocks.find(block => block.name === 'voices')!;
			const copiedInner = copiedChild.childLevel!.blocks.find(block => block.name === 'oscillator')!;
			expect(original.childLevel!.path).toBe(copy.childLevel!.path);
			expect(originalChild.childLevel!.path).toBe(copiedChild.childLevel!.path);
			const revision = state.projectChange.revision;
			const compilerRevision = state.compilerInputRevision;

			store.set('project.activeLevel.selectedBlock', original);
			events.dispatch('openProjectGroup', { codeBlock: original });
			updateViewport(state, 64, 80, events);
			store.set('project.activeLevel.selectedBlock', originalChild);
			events.dispatch('goToRootProjectGroup');

			store.set('project.activeLevel.selectedBlock', copy);
			events.dispatch('openProjectGroup', { codeBlock: copy });
			updateViewport(state, 160, 192, events);
			store.set('project.activeLevel.selectedBlock', copiedChild);
			events.dispatch('openProjectGroup', { codeBlock: copiedChild });
			updateViewport(state, 320, 256, events);
			store.set('project.activeLevel.selectedBlock', copiedInner);

			events.dispatch('goToParentProjectGroup');
			expect(state.project.activeLevel).toBe(copy.childLevel);
			expect(state.viewport).toMatchObject({ x: 160, y: 192 });
			expect(state.project.activeLevel.selectedBlock).toBe(copiedChild);

			events.dispatch('openProjectGroup', { codeBlock: copiedChild });
			expect(state.viewport).toMatchObject({ x: 320, y: 256 });
			expect(state.project.activeLevel.selectedBlock).toBe(copiedInner);
			events.dispatch('goToRootProjectGroup');
			expect(state.project.activeLevel.selectedBlock).toBe(copy);

			events.dispatch('openProjectGroup', { codeBlock: original });
			expect(state.project.activeLevel).toBe(original.childLevel);
			expect(state.viewport).toMatchObject({ x: 64, y: 80 });
			expect(state.project.activeLevel.selectedBlock).toBe(originalChild);
			expect(state.projectChange.revision).toBe(revision);
			expect(state.compilerInputRevision).toBe(compilerRevision);
		} finally {
			store.dispose();
		}
	});

	it('uses contributed placement on the first visit to a group', () => {
		const group = createMockCodeBlock({ name: 'Audio', childLevel: { entries: [], path: '', blocks: [] } });
		const { state, events, dispatch } = setupNavigation([group]);
		vi.mocked(events.dispatch).mockImplementation((name, payload) => {
			if (name !== 'resolveInitialProjectViewport') return;
			const request = payload as EditorLifecycleEvents['resolveInitialProjectViewport'];
			expect(request.level).toBe(group.childLevel);
			request.position = { x: 840, y: 736 };
		});

		dispatch('openProjectGroup', { codeBlock: group });

		expect(state.viewport).toMatchObject({ x: 840, y: 736 });
	});

	it('leaves the viewport and selection unchanged when already at the root', () => {
		const block = createMockCodeBlock();
		const { state, events, dispatch } = setupNavigation([block]);
		state.project.activeLevel.selectedBlock = block;

		dispatch('goToRootProjectGroup');
		dispatch('goToParentProjectGroup');

		expect(state.viewport).toMatchObject({ x: 64, y: -96 });
		expect(state.project.activeLevel.selectedBlock).toBe(block);
		expect(events.dispatch).not.toHaveBeenCalled();
	});

	it('opens a project group by pointing the rendered slice at its nested blocks', () => {
		const nestedProjectCodeBlocks = [createMockCodeBlock({ name: 'nested' })];
		const groupBlock = createMockCodeBlock({
			childLevel: { entries: [], path: '', blocks: nestedProjectCodeBlocks },
		});
		const rootCodeBlocks = [groupBlock];
		const state = createMockState({
			project: {
				rootLevel: { blocks: rootCodeBlocks, selectedBlock: groupBlock },
			},
			viewport: { x: 64, y: 96 },
		});
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();

		registerGroupNavigation(store, events);
		const openGroup = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'openProjectGroup'
		)?.[1];
		openGroup({ codeBlock: groupBlock });

		expect(state.project.rootLevel.blocks).toBe(rootCodeBlocks);
		expect(state.project.activeLevel.blocks).toBe(nestedProjectCodeBlocks);
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		expect(state.viewport.x).toBe(0);
		expect(state.viewport.y).toBe(0);
	});

	it('opens empty project groups', () => {
		const nestedProjectCodeBlocks: [] = [];
		const groupBlock = createMockCodeBlock({
			childLevel: { entries: [], path: '', blocks: nestedProjectCodeBlocks },
		});
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();

		registerGroupNavigation(store, events);
		const openGroup = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'openProjectGroup'
		)?.[1];
		openGroup({ codeBlock: groupBlock });

		expect(state.project.activeLevel.blocks).toBe(nestedProjectCodeBlocks);
	});

	it('returns to the immediate parent slice one level at a time', () => {
		const deepestSlice = [createMockCodeBlock({ name: 'deepest' })];
		const deepestLevel = { entries: [], path: '', blocks: deepestSlice };
		const nestedGroup = createMockCodeBlock({ childLevel: deepestLevel });
		const firstLevelSlice = [nestedGroup];
		const rootGroup = createMockCodeBlock({ childLevel: { entries: [], path: '', blocks: firstLevelSlice } });
		const rootCodeBlocks = [rootGroup];
		const state = createMockState({
			project: {
				rootLevel: { entries: [], path: '', blocks: rootCodeBlocks },
				activeLevel: deepestLevel,
			},
		});
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();

		registerGroupNavigation(store, events);
		const goBack = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'goToParentProjectGroup'
		)?.[1];
		goBack();

		expect(state.project.activeLevel.blocks).toBe(firstLevelSlice);

		goBack();

		expect(state.project.activeLevel.blocks).toBe(rootCodeBlocks);
	});

	it('keeps the root slice active when there is no parent', () => {
		const state = createMockState();
		const rootCodeBlocks = state.project.rootLevel.blocks;
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();

		registerGroupNavigation(store, events);
		const goBack = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'goToParentProjectGroup'
		)?.[1];
		goBack();

		expect(state.project.activeLevel.blocks).toBe(rootCodeBlocks);
	});

	it('ignores ordinary code blocks when opening a group', () => {
		const state = createMockState();
		const originalSlice = state.project.activeLevel.blocks;
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();

		registerGroupNavigation(store, events);
		const openGroup = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'openProjectGroup'
		)?.[1];
		openGroup({ codeBlock: createMockCodeBlock() });

		expect(state.project.activeLevel.blocks).toBe(originalSlice);
	});
});
