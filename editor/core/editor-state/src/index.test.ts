import { EventEmitter } from 'node:events';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EventDispatcher } from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { createMockCodeBlock } from './__tests__/helpers/mockEditorState';
import { createMockEventDispatcherWithVitest } from './__tests__/helpers/mockEventDispatcher';
import { setGridSize } from './index';
import { EMPTY_DEFAULT_PROJECT } from './project/emptyDefaultProject';

describe('editor state lifecycle', () => {
	it('starts in view mode before a project is loaded', () => {
		const events = createMockEventDispatcherWithVitest();
		const store = initState(events, {
			callbacks: {},
		});

		expect(store.getState().editorMode).toBe('view');
		expect(store.getState().gridSizeReady).toBe(false);
		expect(store.getState().viewport).toMatchObject({ vGrid: 0, hGrid: 0 });

		store.dispose();
	});

	it('initializes feature flags with per-editor defaults and host overrides', () => {
		const first = initState(createMockEventDispatcherWithVitest(), { callbacks: {} });
		const second = initState(createMockEventDispatcherWithVitest(), {
			callbacks: {},
			featureFlags: { contextMenu: false },
		});
		try {
			expect(first.getState().featureFlags).toEqual({ contextMenu: true, canvasOverlays: true });
			expect(second.getState().featureFlags).toEqual({ contextMenu: false, canvasOverlays: true });
			second.set('featureFlags.canvasOverlays', false);
			expect(first.getState().featureFlags).toEqual({ contextMenu: true, canvasOverlays: true });
		} finally {
			first.dispose();
			second.dispose();
		}
	});

	it('can install a known grid after initialization', () => {
		const events = createMockEventDispatcherWithVitest();
		const store = initState(events, {
			callbacks: {},
		});
		setGridSize(store.getState(), events, { vGrid: 6, hGrid: 12 });

		expect(store.getState().viewport).toMatchObject({ vGrid: 6, hGrid: 12 });
		expect(store.getState().gridSizeReady).toBe(true);

		store.dispose();
	});

	it('keeps configuration notes in their project and clears them when an empty project is loaded', () => {
		const emitter = new EventEmitter();
		const events = {
			on: emitter.on.bind(emitter),
			off: emitter.off.bind(emitter),
			dispatch: emitter.emit.bind(emitter),
		};
		const store = initState(events, {
			callbacks: {},
		});
		const code = ['note local.editorConfig', '; @config testSetting sample', 'noteEnd'];

		events.dispatch('loadProject', { project: { ...EMPTY_DEFAULT_PROJECT, notes: [{ id: 0, code }] } });

		expect(
			store
				.getState()
				.project.rootLevel.blocks.filter(block => block.blockType === 'note')
				.map(block => block.code)
		).toEqual([code]);
		const state = store.getState();
		expect(state.codeErrors['runtime-directives'][0]?.message).toContain("unknown config path 'testSetting'");
		const projectRevision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;
		store.registerConfigSchemas({ test: { root: 'testSetting', schema: { type: 'string' } } });
		expect(store.getState().editorConfig.testSetting).toBe('sample');
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		expect(state.projectChange.revision).toBe(projectRevision);
		expect(state.compilerInputRevision).toBe(compilerRevision);

		events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });

		expect(store.getState().project.rootLevel.blocks.filter(block => block.blockType === 'note')).toEqual([]);
		expect(store.getState().editorConfig.testSetting).toBeUndefined();
		store.dispose();
	});

	it.each([true, false])('consumes a menu click before dispatching to a code block (activate item: %s)', activate => {
		const handlers = new Map<string, Array<(event: unknown) => void>>();
		const events: EventDispatcher = {
			on: (name, handler) => {
				handlers.set(name, [...(handlers.get(name) ?? []), handler as (event: unknown) => void]);
			},
			off: (name, handler) => {
				handlers.set(
					name,
					(handlers.get(name) ?? []).filter(candidate => candidate !== handler)
				);
			},
			dispatch: (name, ...[event]) => {
				for (const handler of handlers.get(name) ?? []) {
					if ((event as { stopPropagation?: boolean } | undefined)?.stopPropagation) break;
					handler(event);
				}
			},
		};
		const store = initState(events, {
			callbacks: {},
		});
		setGridSize(store.getState(), events, TEST_GRID_SIZE);
		events.dispatch('enterEditMode');
		const state = store.getState();
		const codeBlock = createMockCodeBlock({
			x: 0,
			y: 0,
			width: 192,
			height: 96,
			blockType: 'module',
			code: ['module synth', 'int value 2', 'moduleEnd'],
		});
		state.viewport.x = 0;
		state.viewport.y = 0;
		state.project.activeLevel.blocks = [codeBlock];
		state.project.activeLevel.selectedBlock = codeBlock;
		state.contextMenu.open = true;
		state.contextMenu.items = [
			{
				title: 'Test action',
				action: 'testMenuAction',
				payload: { codeBlock },
				close: true,
			},
		];
		const onCodeBlockPointerDown = vi.fn();
		events.on('codeBlockPointerDown', onCodeBlockPointerDown);
		const onMenuAction = vi.fn();
		events.on('testMenuAction', onMenuAction);
		events.on('contextMenuPointerDown', () => {
			if (activate) events.dispatch('activateContextMenuItem', { index: 0, x: 17, y: 1 });
			else events.dispatch('closeContextMenu');
		});
		const click = {
			x: 17,
			y: 1,
			movementX: 0,
			movementY: 0,
			buttons: 1,
			altKey: false,
			canvasWidth: 800,
			canvasHeight: 600,
			stopPropagation: false,
		};

		events.dispatch('pointerdown', click);

		expect(state.contextMenu.open).toBe(false);
		expect(click.stopPropagation).toBe(true);
		expect(onCodeBlockPointerDown).not.toHaveBeenCalled();
		expect(onMenuAction).toHaveBeenCalledTimes(activate ? 1 : 0);
		expect(codeBlock.code[1]).toBe('int value 2');
		expect(state.project.draggedCodeBlock).toBeUndefined();

		store.dispose();
	});
});
