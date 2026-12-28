import { EventEmitter } from 'node:events';
import { compileProject } from '@8f4e/compiler';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { CodeBlockLayoutsChangedEvent, EditorCodeBlock } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, vi } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import {
	applyCodeBlockSourceEdits,
	markGridSizePending,
	projectCompilerResult,
	serializeToProject,
	setGridSize,
} from '~/index';

it('refreshes hide validation from accepted connector metadata', async () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	try {
		store.projectTransactions.load(
			parseProjectSource(`8f4e/v1
constants sizes
const ZERO 0
constantsEnd
entry main
module sample
use sizes
; @hide
int*[] pointers ZERO
moduleEnd
entryEnd`)
		);
		const state = store.getState();
		const block = state.project.activeLevel.blocks.find(candidate => candidate.name === 'sample')!;
		expect(block.hideAfterSourceLineIndex).toBeUndefined();
		expect(state.codeErrors['runtime-directives']).toContainEqual(
			expect.objectContaining({
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				message: '@hide must follow all connector declarations',
			})
		);

		const compiled = await compileProject(serializeToProject(state));
		store.set(
			'compiler.result',
			projectCompilerResult({ ...compiled, memoryGeneration: 1 }, state.compilerInputRevision)
		);

		expect(block.hideAfterSourceLineIndex).toBe(2);
		expect(state.codeErrors['runtime-directives']).not.toContainEqual(
			expect.objectContaining({
				codeBlockId: block.creationIndex,
				projectPath: block.projectPath,
				message: '@hide must follow all connector declarations',
			})
		);
	} finally {
		store.dispose();
	}
});

it('settles source and configuration immediately, but publishes pixel layout only once the grid is available', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, {
		callbacks: {},
		editorConfigSchemaContributions: { test: { root: 'test', schema: { type: 'string' } } },
	});
	const state = store.getState();
	const onLayout = vi.fn();
	const unsubscribeLayout = store.layout.subscribe({ settled: onLayout });
	const notifications: string[] = [];
	events.on('codeBlockLayoutsChanged', () => notifications.push('layout'));
	events.on('gridSizeChanged', () => {
		// Core handles this notification before consumers and settles the affected geometry.
		expect(state.gridSizeReady).toBe(false);
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		expect(block.x).toBe(4 * state.viewport.vGrid);
		expect(block.y).toBe(5 * state.viewport.hGrid);
		notifications.push('grid-changed');
	});
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1
entry main
module sample
; @pos 4 5
; @config test enabled
moduleEnd
entryEnd`),
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		expect(state.viewport).toMatchObject({ vGrid: 0, hGrid: 0 });
		expect(state.gridSizeReady).toBe(false);
		expect(state.editorConfig.test).toBe('enabled');
		expect(state.compilerInputRevision).toBeGreaterThan(0);
		expect(block).toMatchObject({ gridX: 4, gridY: 5, x: 0, y: 0, width: 0, height: 0 });
		expect(state.project.entryBounds).toEqual([]);
		expect(onLayout).not.toHaveBeenCalled();
		expect(notifications).toEqual([]);

		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(block).toMatchObject({ x: 24, y: 60, height: 48 });
		expect(block.width).toBeGreaterThan(0);
		expect(state.project.entryBounds).toHaveLength(1);
		expect(onLayout).toHaveBeenCalled();
		expect(notifications).toEqual(['layout', 'grid-changed']);
		expect(state.gridSizeReady).toBe(true);

		notifications.length = 0;
		markGridSizePending(state);
		expect(state.gridSizeReady).toBe(false);
		expect(state.viewport).toMatchObject({ vGrid: 6, hGrid: 12 });
		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(notifications).toEqual([]);
		expect(state.gridSizeReady).toBe(true);

		notifications.length = 0;
		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(notifications).toEqual([]);

		setGridSize(state, events, { vGrid: 7, hGrid: 14 });
		expect(block).toMatchObject({ x: 28, y: 70, height: 56 });
		expect(notifications).toEqual(['layout', 'grid-changed']);
		expect(state.gridSizeReady).toBe(true);
	} finally {
		unsubscribeLayout();
		store.dispose();
	}
});

it('continues laying out source while a replacement grid is pending', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, { vGrid: 6, hGrid: 12 });
	const state = store.getState();
	const onLayout = vi.fn();
	const unsubscribeLayout = store.layout.subscribe({ settled: onLayout });
	try {
		markGridSizePending(state);
		events.dispatch('loadProject', {
			project: parseProjectSource('8f4e/v1\nnote sample\n; @pos 4 5\nnoteEnd'),
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		expect(state.gridSizeReady).toBe(false);
		expect(block).toMatchObject({ x: 24, y: 60, height: 36 });
		expect(block.width).toBeGreaterThan(0);
		expect(onLayout).toHaveBeenCalledWith(expect.objectContaining({ codeBlock: block, state }));

		setGridSize(state, events, { vGrid: 8, hGrid: 16 });
		expect(block).toMatchObject({ x: 32, y: 80, height: 48 });
		expect(state.gridSizeReady).toBe(true);
	} finally {
		unsubscribeLayout();
		store.dispose();
	}
});

it('publishes the updated compiler source and revision before pixel layout is available', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	const state = store.getState();
	const code = ['module sample', 'int value 1', 'moduleEnd'];
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1\nentry main\n${code.join('\n')}\nentryEnd`),
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		const snapshot = () => ({
			revision: state.compilerInputRevision,
			module: serializeToProject(state).execution.find(block => block.type === 'module'),
		});
		const before = snapshot();
		expect(before.module).toEqual({ type: 'module', entry: 'main', id: block.creationIndex, code });
		expect(state.gridSizeReady).toBe(false);

		const changed = vi.fn(snapshot);
		store.subscribe('compilerInputRevision', changed);
		const nextCode = ['module sample', 'int value 2', 'moduleEnd'];
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: nextCode }]);
		expect(changed).toHaveBeenCalledOnce();
		expect(changed.mock.results[0].value).toEqual({
			revision: before.revision + 1,
			module: { type: 'module', entry: 'main', id: block.creationIndex, code: nextCode },
		});
		expect(state.gridSizeReady).toBe(false);

		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(snapshot()).toEqual(changed.mock.results[0].value);
		expect(changed).toHaveBeenCalledOnce();
	} finally {
		store.dispose();
	}
});

it('refreshes source directive facts on edits and reuses them for layout changes', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	const state = store.getState();
	const contribution = store.layout.createContribution();
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1
constants env
constantsEnd
entry main
module sample
; @hide off
; hidden content
moduleEnd
entryEnd`),
		});
		const block = state.project.activeLevel.blocks.find(block => block.name === 'sample')!;
		expect(block.hideAfterSourceLineIndex).toBeUndefined();
		const initialDirectives = block.parsedDirectives;

		const code = ['module sample', '; @hide', '; hidden content', 'moduleEnd'];
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code }]);
		expect(block.parsedDirectives).not.toBe(initialDirectives);
		const directives = block.parsedDirectives;
		expect(state.gridSizeReady).toBe(false);
		expect(block).toMatchObject({
			hideAfterSourceLineIndex: 1,
			height: 0,
		});
		expect(
			serializeToProject(state).execution.find(block => block.type === 'module' && block.code[0] === code[0])
		).toMatchObject({ code });
		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(block.displayModel.lines.map(line => line.text)).toEqual([code[0], code[1], '...']);
		expect(block.height).toBe(3 * state.viewport.hGrid);

		events.dispatch('enterEditMode');
		store.set('project.activeLevel.selectedBlock', block);
		expect(block.displayModel.lines.map(line => line.text)).toEqual(code);
		expect(block.height).toBe(code.length * state.viewport.hGrid);

		store.set('project.activeLevel.selectedBlock', undefined);
		expect(block.displayModel.lines.map(line => line.text)).toEqual([code[0], code[1], '...']);

		setGridSize(state, events, { vGrid: 8, hGrid: 16 });
		expect(block.displayModel.lines.map(line => line.text)).toEqual([code[0], code[1], '...']);
		expect(block.height).toBe(3 * state.viewport.hGrid);

		contribution.update(block, { gaps: [{ sourceLineIndex: 0, heightInRows: 2 }] });
		expect(block.height).toBe(5 * state.viewport.hGrid);
		expect(block.gaps.find(gap => gap.displayRow === 0)?.heightInRows).toBe(2);
		expect(block.parsedDirectives).toBe(directives);
		expect(block.hideAfterSourceLineIndex).toBe(1);

		const updatedCode = ['module sample', '; visible content', '; @hide', '; edited hidden content', 'moduleEnd'];
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: updatedCode }]);
		expect(block.parsedDirectives).not.toBe(directives);
		expect(block.hideAfterSourceLineIndex).toBe(2);
		expect(block.displayModel.lines.map(line => line.text)).toEqual([...updatedCode.slice(0, 3), '...']);
		expect(block.height).toBe(6 * state.viewport.hGrid);
	} finally {
		contribution.dispose();
		store.dispose();
	}
});

it('announces completed layouts after environment source preparation and contribution updates during project loading', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	const state = store.getState();
	const contribution = store.layout.createContribution();
	const completedLayouts: boolean[] = [];
	store.subscribe('codeErrors', () => {
		for (const block of state.project.activeLevel.blocks) {
			if (block.name === 'imported') {
				contribution.update(block, {
					gaps: [{ sourceLineIndex: 2, heightInRows: 2 }],
				});
			}
		}
	});
	events.on('codeBlockLayoutsChanged', ({ codeBlocks }: CodeBlockLayoutsChangedEvent) => {
		completedLayouts.push(
			codeBlocks.every(block =>
				block.displayModel.lines.every(line => line.isPlaceholder || line.text === block.code[line.sourceLineIndex])
			)
		);
	});
	try {
		events.dispatch('loadProject', {
			project: parseProjectSource(`8f4e/v1
constants env
${Array.from({ length: 20 }, (_, index) => `const SAVED_${index} ${index}`).join('\n')}
constantsEnd
note imported
; @config audioRuntime.enabled true
Imported project
noteEnd`),
		});
		expect(completedLayouts.length).toBeGreaterThan(0);
		expect(completedLayouts).not.toContain(false);
		const env = state.project.activeLevel.blocks.find(block => block.name === 'env')!;
		expect(env.code).not.toContain('const SAVED_0 0');
		expect(state.project.activeLevel.blocks.find(block => block.name === 'imported')!.gaps.length).toBe(1);
	} finally {
		contribution.dispose();
		store.dispose();
	}
});

it('notifies only affected blocks after dependent layout contributions settle', () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	events.dispatch('loadProject', {
		project: parseProjectSource(`8f4e/v1
note first
First block
noteEnd
note second
Second block
noteEnd`),
	});
	const state = store.getState();
	const first = state.project.activeLevel.blocks.find(block => block.name === 'first')!;
	const second = state.project.activeLevel.blocks.find(block => block.name === 'second')!;
	const contribution = store.layout.createContribution();
	const dependent = store.layout.createContribution();
	const notifications: Array<readonly EditorCodeBlock[]> = [];
	let updateDependent = false;
	const unsubscribe = store.layout.subscribe({
		request: ({ codeBlock }) => {
			if (updateDependent && codeBlock === first) {
				dependent.update(second, { gaps: [{ sourceLineIndex: 1, heightInRows: 3 }] });
			}
		},
	});
	events.on('codeBlockLayoutsChanged', ({ codeBlocks }: CodeBlockLayoutsChangedEvent) => {
		notifications.push([...codeBlocks]);
	});
	try {
		contribution.update(first, { gaps: [{ sourceLineIndex: 1, heightInRows: 1 }] });
		expect(notifications).toEqual([[first]]);
		notifications.length = 0;
		updateDependent = true;
		contribution.update(first, { gaps: [{ sourceLineIndex: 1, heightInRows: 2 }] });
		expect(notifications).toEqual([[first, second]]);
		expect(first.height).toBe(5 * state.viewport.hGrid);
		expect(second.height).toBe(6 * state.viewport.hGrid);
	} finally {
		unsubscribe();
		dependent.dispose();
		contribution.dispose();
		store.dispose();
	}
});
