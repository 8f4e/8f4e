import { EventEmitter } from 'node:events';
import initState, {
	EMPTY_DEFAULT_PROJECT,
	insertCodeBlocks,
	serializeCodeBlocks,
	setGridSize,
} from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { InternalPointerEvent } from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { createEditorRenderRegistry, type DrawContext, type MemoryViews, textToGlyphIds } from '@8f4e/web-ui';
import { afterEach, expect, it, vi } from 'vitest';
import { createJumpToErrorPlugin } from './index';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	events.dispatch('resize', { canvasWidth: 640, canvasHeight: 384 });
	events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [
				{ type: 'module', entry: 'main', id: 7, code: ['module target', '; @pos 100 200', 'push 1', 'moduleEnd'] },
			],
		},
	});
	const state = store.getState();
	const block = state.project.activeLevel.blocks.find(block => block.name === 'target')!;
	const renderRegistry = createEditorRenderRegistry();

	const dispose = createJumpToErrorPlugin({ layer: INPUT_LAYERS.canvasOverlay }).setup({
		store,
		events,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
		renderRegistry,
	});
	cleanups.push(store.dispose, dispose);
	const drawFill = vi.fn();
	const drawGlyphs = vi.fn();
	const draw = { drawFill, drawGlyphs, startGroup: vi.fn(), endGroup: vi.fn() } as unknown as DrawContext;
	const render = () =>
		renderRegistry.drawCanvasOverlays({
			draw,
			state,
			viewport: state.viewport,
			blockPositions: { ordered: [], byCodeBlock: new Map() },
			memoryViews: {} as MemoryViews,
		});
	const press = (overrides: Partial<InternalPointerEvent> = {}) => {
		const event = {
			x: state.viewport.width - 2 * state.viewport.vGrid,
			y: state.viewport.height - 2 * state.viewport.hGrid,
			buttons: 1,
			stopPropagation: false,
			...overrides,
		} as InternalPointerEvent;
		events.dispatch('pointerdown', event);
		return event;
	};
	const addError = () =>
		store.set('codeErrors.custom', [
			{ codeBlockId: block.creationIndex, projectPath: block.projectPath, lineNumber: 2, message: 'Error message' },
		]);
	return { store, state, block, events, render, drawFill, drawGlyphs, press, addError, dispose };
}

it('shows a viewport-fixed button only while a contributed source error exists', () => {
	const test = setup();
	test.render();
	expect(test.drawGlyphs).not.toHaveBeenCalled();
	test.addError();
	test.render();
	expect(test.drawGlyphs.mock.calls.at(-1)?.[2]).toEqual(textToGlyphIds('Jump to error'));
	const first = test.drawFill.mock.calls.at(-1);
	test.state.viewport.x = 1000;
	test.state.viewport.y = 2000;
	test.render();
	expect(test.drawFill.mock.calls.at(-1)).toEqual(first);
	test.store.set('codeErrors.custom', []);
	test.drawGlyphs.mockClear();
	test.render();
	expect(test.drawGlyphs).not.toHaveBeenCalled();
});

it('centers the error source line with reserved rows above it and preserves source revisions', () => {
	const test = setup();
	test.addError();
	const contribution = test.store.layout.createContribution();
	contribution.update(test.block, { gaps: [{ sourceLineIndex: 0, heightInRows: 3 }] });
	const revision = test.state.projectChange.revision;
	const compilerRevision = test.state.compilerInputRevision;
	const viewportChanged = vi.fn();
	test.events.on('viewportChanged', viewportChanged);
	expect(test.press().stopPropagation).toBe(true);
	expect(test.state.project.activeLevel.selectedBlock).toBe(test.block);
	expect(test.state.viewport.x).toBe(test.block.x + test.block.width / 2 - 320);
	expect(test.state.viewport.y).toBe(test.block.y + 5.5 * test.state.viewport.hGrid - 192);
	expect(viewportChanged).toHaveBeenCalledExactlyOnceWith({
		previousX: 0,
		previousY: 0,
		x: test.state.viewport.x,
		y: test.state.viewport.y,
	});
	expect(test.state.projectChange.revision).toBe(revision);
	expect(test.state.compilerInputRevision).toBe(compilerRevision);
	const release = { stopPropagation: false } as InternalPointerEvent;
	test.events.dispatch('pointerup', release);
	expect(release.stopPropagation).toBe(true);
});

it('releases a claimed overlay press on project replacement', () => {
	const test = setup();
	test.addError();
	expect(test.press().stopPropagation).toBe(true);
	test.events.dispatch('projectWillReplace');
	const release = { stopPropagation: false } as InternalPointerEvent;
	test.events.dispatch('pointerup', release);
	expect(release.stopPropagation).toBe(false);
});

it('ignores outside presses, non-primary presses, and stale errors', () => {
	const test = setup();
	test.addError();
	expect(test.press({ x: 0, y: 0 }).stopPropagation).toBe(false);
	expect(test.press({ buttons: 2 }).stopPropagation).toBe(false);
	test.store.set('codeErrors.custom', [{ codeBlockId: 999, projectPath: '', lineNumber: 2, message: 'Stale' }]);
	expect(test.press().stopPropagation).toBe(false);
	test.render();
	expect(test.drawGlyphs).not.toHaveBeenCalled();
});

it('opens a nested project for document errors and targets a copied group by its identity', () => {
	const test = setup();
	test.events.dispatch('loadProject', {
		project: parseProjectSource(`8f4e/v1
entry main
group audio
entry main
group nested
entry main
module child
push 1
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`),
	});
	const root = test.state.project.rootLevel;
	const audio = root.blocks.find(block => block.name === 'audio')!;
	test.events.dispatch('enterEditMode');
	const [copy] = insertCodeBlocks(test.store, {
		x: 240,
		y: 128,
		blocks: serializeCodeBlocks([audio], audio, test.state.project.longDirectiveArguments),
	});
	expect(copy.childLevel!.path).toBe(audio.childLevel!.path);
	const nested = audio.childLevel!.blocks.find(block => block.name === 'nested')!;
	const child = nested.childLevel!.blocks[0];
	test.store.set('codeErrors.custom', [
		{ codeBlockId: child.creationIndex, projectPath: child.projectPath, lineNumber: 1, message: 'Child error' },
	]);
	test.press();
	expect(test.state.project.activeLevel).toBe(nested.childLevel);
	expect(test.state.project.activeLevel.selectedBlock).toBe(child);
	test.store.set('codeErrors.custom', [
		{ codeBlockId: copy.creationIndex, projectPath: copy.projectPath, lineNumber: 0, message: 'Group error' },
	]);
	test.press();
	expect(test.state.project.activeLevel).toBe(root);
	expect(test.state.project.activeLevel.selectedBlock).toBe(copy);
});

it('releases its drawer, subscriptions, and input handlers on disposal', () => {
	const test = setup();
	test.addError();
	test.dispose();
	test.render();
	expect(test.drawGlyphs).not.toHaveBeenCalled();
	expect(test.press().stopPropagation).toBe(false);
	expect(test.state.codeErrors.custom).toHaveLength(1);
});

it.each(['hidden', 'dialog', 'menu'])('leaves %s overlay input alone', blocked => {
	const test = setup();
	test.addError();
	if (blocked === 'hidden') test.state.featureFlags.canvasOverlays = false;
	if (blocked === 'dialog')
		test.events.dispatch('addDialog', { id: 'modal', title: 'Modal', text: 'Wait', buttons: [] });
	if (blocked === 'menu') test.state.contextMenu.open = true;
	const viewport = { x: test.state.viewport.x, y: test.state.viewport.y };
	test.press();
	expect(test.state.viewport).toMatchObject(viewport);
});

it('keeps contributor/list order while skipping stale locations and refreshing cleared contributions', () => {
	const test = setup();
	const first = {
		codeBlockId: test.block.creationIndex,
		projectPath: test.block.projectPath,
		lineNumber: 2,
		message: 'First',
	};
	const second = {
		codeBlockId: test.block.creationIndex,
		projectPath: test.block.projectPath,
		lineNumber: 1,
		message: 'Second',
	};
	test.store.set('codeErrors.first', [{ codeBlockId: 999, projectPath: '', lineNumber: 0, message: 'Stale' }, first]);
	test.store.set('codeErrors.second', [second]);
	test.press();
	expect(test.state.viewport.y).toBe(test.block.y + (first.lineNumber + 0.5) * test.state.viewport.hGrid - 192);
	test.store.set('codeErrors.first', []);
	test.press();
	expect(test.state.viewport.y).toBe(test.block.y + (second.lineNumber + 0.5) * test.state.viewport.hGrid - 192);
});
