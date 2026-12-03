import { EventEmitter } from 'node:events';
import type { EditorLifecycleEvents, EventDispatcher } from '@8f4e/editor-state-types';
import type { ProjectObjectModel } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initState, { setGridSize, subscribeToBlockPreparation } from '~/index';
import { EMPTY_DEFAULT_PROJECT } from '~/project/emptyDefaultProject';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(initializeGrid = true) {
	const emitter = new EventEmitter();
	const events: EventDispatcher = {
		on: emitter.on.bind(emitter),
		off: emitter.off.bind(emitter),
		dispatch: emitter.emit.bind(emitter),
	};
	const store = initState(events, { callbacks: {} });
	const state = store.getState();
	cleanups.push(store.dispose);
	events.dispatch('resize', { canvasWidth: 200, canvasHeight: 200 });
	if (initializeGrid) setGridSize(state, events, { vGrid: 8, hGrid: 16 });
	const load = (project: ProjectObjectModel) => events.dispatch('loadProject', { project });
	const loadSource = (source: string) => load(parseProjectSource(`8f4e/v1\n${source}`));
	const block = (name: string) => state.project.activeLevel.blocks.find(block => block.name === name)!;
	return { store, state, events, load, loadSource, block };
}

describe('project loading and block layout', () => {
	it('renders project-level includes blocks from imported project state', () => {
		const { state, load } = setup();
		const includesBlock = ['includes', 'include std/events/risingEdge', 'includesEnd'];
		load({
			...EMPTY_DEFAULT_PROJECT,
			includes: [{ id: 0, code: includesBlock }],
			execution: [{ type: 'module', id: 1, code: ['module main', 'moduleEnd'], entry: 'main' }],
		});
		expect(state.project.activeLevel.blocks).toHaveLength(3);
		expect(state.project.activeLevel.blocks.find(block => block.blockType === 'includes')?.code).toEqual(includesBlock);
	});

	it('renders root blocks and project-group blocks while retaining nested slices', () => {
		const { state, loadSource, block } = setup();
		loadSource(`entry main
module root
moduleEnd
group Audio
; keep this comment
expose level &voice:level
entry main
module voice
moduleEnd
entryEnd
groupEnd
entryEnd`);
		expect(state.project.activeLevel.blocks).toBe(state.project.rootLevel.blocks);
		expect(state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'root', 'Audio']);
		const group = block('Audio');
		expect(group.projectPath).toBe('');
		expect(group.code).toEqual(['group Audio', '; keep this comment', 'expose level &voice:level', 'groupEnd']);
		expect(group.childLevel?.blocks).toHaveLength(1);
		expect(group.childLevel?.blocks[0]).toMatchObject({
			name: 'voice',
			entry: 'main',
			projectPath: 'Audio',
			code: ['module voice', 'moduleEnd'],
		});
		expect(state.project.activeLevel.blocks.some(block => block.name === 'voice')).toBe(false);
	});

	it('retains imported entry membership in root and nested project views', () => {
		const { state, events, loadSource, block } = setup();
		loadSource(`entry main
group audio
; @pos 10 20
entry main
group voices
; @pos 30 40
entry main
module voice
; @pos 50 60
float out
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd
entry test
group checks
; @pos -20 -10
entry main
entryEnd
groupEnd
entryEnd`);
		const root = state.project.rootLevel.blocks;
		const audio = block('audio');
		expect(audio.entry).toBe('main');
		expect(state.project.activeLevel.entries).toEqual(['main', 'test']);
		expect(block('checks').entry).toBe('test');

		events.dispatch('openProjectGroup', { codeBlock: audio });
		const voices = block('voices');
		expect(state.project.activeLevel.entries).toEqual(['main']);
		expect(voices.entry).toBe('main');

		events.dispatch('openProjectGroup', { codeBlock: voices });
		expect(state.project.activeLevel.blocks[0].name).toBe('voice');
		expect(state.project.activeLevel.entries).toEqual(['main']);
		expect(block('voice').entry).toBe('main');

		events.dispatch('goToParentProjectGroup');
		events.dispatch('goToParentProjectGroup');
		expect(state.project.activeLevel.blocks).toBe(root);
		expect(state.project.activeLevel.entries).toEqual(['main', 'test']);
	});

	it('resets the rendered slice pointer to the new root when a project reloads', () => {
		const { state, events, loadSource, block } = setup();
		loadSource('entry main\ngroup Audio\nentry main\nmodule voice\nmoduleEnd\nentryEnd\ngroupEnd\nentryEnd');
		expect(state.compilerInputRevision).toBe(1);
		const firstRoot = state.project.rootLevel.blocks;
		events.dispatch('openProjectGroup', { codeBlock: block('Audio') });
		expect(state.project.activeLevel.path).toBe('Audio');

		loadSource('entry main\nmodule replacement\nmoduleEnd\nentryEnd');

		expect(state.project.rootLevel.blocks).not.toBe(firstRoot);
		expect(state.project.activeLevel.blocks).toBe(state.project.rootLevel.blocks);
		expect(state.compilerInputRevision).toBe(2);
		expect(state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'replacement']);
	});

	it('resolves initial placement with settled project layout without selecting a block', () => {
		const { state, events, loadSource, block } = setup();
		const resolvePosition = vi.fn((request: EditorLifecycleEvents['resolveInitialProjectViewport']) => {
			expect(request.level).toBe(state.project.activeLevel);
			const main = block('main');
			expect(main).toMatchObject({ x: 80, y: 320, height: 48 });
			expect(main.width).toBeGreaterThan(0);
			request.position = { x: 80, y: 320 };
		});
		events.on('resolveInitialProjectViewport', resolvePosition);
		loadSource('entry main\nmodule main\n; @pos 10 20\nmoduleEnd\nentryEnd');
		expect(state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'main']);
		expect(state.project.activeLevel.selectedBlock).toBeUndefined();
		expect(state.viewport).toMatchObject({ x: 80, y: 320 });
		expect(resolvePosition).toHaveBeenCalledOnce();
	});
});

describe('code block layout invalidation', () => {
	it('folds the departing selection and expands the remembered selection when switching levels', () => {
		const { store, events, loadSource, block } = setup();
		loadSource(`note root
; @hide
root content
noteEnd
entry main
group child
note nested
; @hide
nested content
noteEnd
groupEnd
entryEnd`);
		const root = block('root');
		const group = block('child');
		const nested = group.childLevel!.blocks.find(block => block.name === 'nested')!;
		const displayed = (codeBlock: typeof root) => codeBlock.displayModel.lines.map(line => line.text);
		const foldedRoot = displayed(root);

		store.set('project.activeLevel.selectedBlock', root);
		expect(displayed(root)).toContain('root content');
		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(displayed(root)).toEqual(foldedRoot);
		const foldedNested = displayed(nested);
		store.set('project.activeLevel.selectedBlock', nested);
		expect(displayed(nested)).toContain('nested content');

		const onLayoutsChanged = vi.fn(() => {
			expect(displayed(root)).toContain('root content');
			expect(displayed(nested)).toEqual(foldedNested);
		});
		events.on('codeBlockLayoutsChanged', onLayoutsChanged);
		events.dispatch('goToParentProjectGroup');
		expect(onLayoutsChanged).toHaveBeenCalled();
		events.off('codeBlockLayoutsChanged', onLayoutsChanged);
		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(displayed(root)).toEqual(foldedRoot);
		expect(displayed(nested)).toContain('nested content');
	});

	it('supports explicit data-dependent block preparation without recalculating layout', () => {
		const { store, state, events, loadSource, block } = setup(false);
		loadSource('entry main\ngroup child\nentry main\nmodule voice\nmoduleEnd\nentryEnd\ngroupEnd\nentryEnd');
		const prepare = vi.fn();
		const unsubscribe = subscribeToBlockPreparation(store, store.layout, 'compiler.result', { settled: prepare });
		cleanups.push(unsubscribe);
		const onLayoutsChanged = vi.fn();
		events.on('codeBlockLayoutsChanged', onLayoutsChanged);

		store.set('compiler.result', { ...state.compiler.result, inputRevision: state.compilerInputRevision });
		expect(prepare).not.toHaveBeenCalled();
		expect(onLayoutsChanged).not.toHaveBeenCalled();

		setGridSize(state, events, { vGrid: 8, hGrid: 16 });
		expect(prepare).toHaveBeenCalledWith({ codeBlock: block('child'), state });
		prepare.mockClear();
		onLayoutsChanged.mockClear();

		store.set('compiler.isCompiling', true);
		store.set('compiler.isCompiling', false);
		expect(prepare).not.toHaveBeenCalled();
		expect(onLayoutsChanged).not.toHaveBeenCalled();

		store.set('compiler.result', { ...state.compiler.result });
		expect(prepare.mock.calls).toEqual(state.project.activeLevel.blocks.map(codeBlock => [{ codeBlock, state }]));
		expect(onLayoutsChanged).not.toHaveBeenCalled();

		events.dispatch('openProjectGroup', { codeBlock: block('child') });
		expect(prepare).toHaveBeenCalledWith({ codeBlock: block('voice'), state });
		prepare.mockClear();
		onLayoutsChanged.mockClear();
		store.set('compiler.result', { ...state.compiler.result });
		expect(prepare).toHaveBeenCalledExactlyOnceWith({ codeBlock: block('voice'), state });
		expect(onLayoutsChanged).not.toHaveBeenCalled();

		unsubscribe();
		prepare.mockClear();
		store.set('compiler.result', { ...state.compiler.result });
		events.dispatch('gridSizeChanged');
		expect(prepare).not.toHaveBeenCalled();
	});

	it('reuses the last requested block data when refreshing compiler-dependent geometry', () => {
		const { store, state, loadSource, block } = setup();
		loadSource('note sample\n; data\nnoteEnd');
		const sample = block('sample');
		const contribution = store.layout.createContribution();
		const request = vi.fn(({ codeBlock }: { codeBlock: typeof sample }) => {
			const data = { code: codeBlock.code };
			if (codeBlock === sample) contribution.update(codeBlock, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
			return data;
		});
		const settled = vi.fn();
		const unsubscribe = subscribeToBlockPreparation(store, store.layout, 'compiler.result', { request, settled });
		cleanups.push(contribution.dispose, unsubscribe);
		const requested = request.mock.calls.findLastIndex(([{ codeBlock }]) => codeBlock === sample);
		const data = request.mock.results[requested].value;
		expect(settled.mock.calls.filter(([{ codeBlock }]) => codeBlock === sample)).toEqual([
			[{ codeBlock: sample, state }, data],
		]);
		request.mockClear();
		settled.mockClear();
		store.set('compiler.result', { ...state.compiler.result });
		expect(request).not.toHaveBeenCalled();
		expect(settled.mock.calls.find(([{ codeBlock }]) => codeBlock === sample)?.[1]).toBe(data);
	});
});
