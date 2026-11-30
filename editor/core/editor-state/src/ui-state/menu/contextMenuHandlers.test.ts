import createStateManager from '@8f4e/state-manager';
import { describe, expect, it, type MockInstance, vi } from 'vitest';
import { createMockCodeBlock, createMockState } from '~/__tests__/helpers/mockEditorState';

import { createMockEventDispatcherWithVitest } from '~/__tests__/helpers/mockEventDispatcher';
import registerContextMenuHandlers from './contextMenuHandlers';
import createMenuRegistry from './menuRegistry';

describe('contextMenu effect', () => {
	it.each([false, true])('separates main-menu contributions without trailing dividers: %s', async contributed => {
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const items = createMenuRegistry();
		if (contributed) items.registerItem('mainMenu', () => ({ title: 'Inspect', action: 'inspect' }));
		const dispose = registerContextMenuHandlers(store, events, items);
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'contextmenu')![1]({ x: 100, y: 112 });
		expect(state.contextMenu.items).toEqual(contributed ? [{ title: 'Inspect', action: 'inspect' }] : []);
		expect(state.contextMenu.open).toBe(contributed);
		dispose();
		store.dispose();
	});
	it('does not leave an empty block menu open when no actions are contributed', async () => {
		const codeBlock = createMockCodeBlock();
		const state = createMockState({ project: { activeLevel: { blocks: [codeBlock] } } });
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const dispose = registerContextMenuHandlers(store, events, createMenuRegistry());
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'contextmenu')![1]({ x: codeBlock.x + 8, y: codeBlock.y + 8 });
		expect(state.contextMenu.items).toEqual([]);
		expect(state.contextMenu.open).toBe(false);
		dispose();
		store.dispose();
	});
	it('navigates registered menus with caller-owned payloads and rebuilds parents on Back', async () => {
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const registry = createMenuRegistry();
		registry.registerItem('mainMenu', () => ({ title: 'Inspect', action: 'inspect' }));
		const generate = vi.fn(async (_state, { page }: { page: number }) => [
			{ title: `Page ${page}`, action: 'inspectPage' },
		]);
		const unregister = registry.registerMenu('inspector', generate);
		const cleanup = registerContextMenuHandlers(store, events, registry);
		const onOpenSubMenu = vi.mocked(events.on).mock.calls.find(([name]) => name === 'openSubMenu')![1];
		const onMenuBack = vi.mocked(events.on).mock.calls.find(([name]) => name === 'menuBack')![1];
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'contextmenu')![1]({ x: 100, y: 112 });
		await onOpenSubMenu({ menu: 'inspector', payload: { page: 1 } });
		await onOpenSubMenu({ menu: 'inspector', payload: { page: 2 } });
		expect(state.contextMenu.items[1].title).toContain('Page 2');
		await onMenuBack();
		expect(generate.mock.calls.map(([, payload]) => payload)).toEqual([{ page: 1 }, { page: 2 }, { page: 1 }]);
		expect(state.contextMenu.items[1].title).toContain('Page 1');
		await onMenuBack();
		expect(state.contextMenu.items.some(item => item.action === 'menuBack')).toBe(false);
		expect(state.contextMenu.items).toEqual([{ title: 'Inspect', action: 'inspect' }]);
		unregister();
		cleanup();
		store.dispose();
	});

	it('starts a fresh navigation stack when reopening the context menu', async () => {
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const registry = createMenuRegistry();
		registry.registerMenu('inspector', () => [{ title: 'Inspect', action: 'inspect' }]);
		const cleanup = registerContextMenuHandlers(store, events, registry);
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'openSubMenu')![1]({ menu: 'inspector' });
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'contextmenu')![1]({ x: 100, y: 112 });
		expect(state.contextMenu.menuStack).toEqual([{ menu: 'mainMenu' }]);
		cleanup();
		store.dispose();
	});

	it('rebuilds contributed items when opening and revisiting the block submenu', async () => {
		const codeBlock = createMockCodeBlock({ name: 'first' });
		const state = createMockState({
			project: { activeLevel: { entries: [], path: '', blocks: [codeBlock] } },
		});
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const items = createMenuRegistry();
		items.registerItem('codeBlockMenu', ({ codeBlock }) => ({
			title: `Inspect ${codeBlock.name}`,
			action: 'inspect',
			payload: { codeBlock },
		}));
		const cleanup = registerContextMenuHandlers(store, events, items);
		const onCalls = (events.on as unknown as MockInstance).mock.calls;
		const onOpenSubMenu = onCalls.find(call => call[0] === 'openSubMenu')![1];
		const onMenuBack = onCalls.find(call => call[0] === 'menuBack')![1];
		await onCalls.find(call => call[0] === 'contextmenu')![1]({ x: codeBlock.x + 8, y: codeBlock.y + 8 });
		expect(state.contextMenu.items.find(item => item.action === 'inspect')?.payload?.codeBlock).toBe(codeBlock);
		await onOpenSubMenu({ menu: 'mainMenu' });
		codeBlock.name = 'updated';
		await onMenuBack();
		expect(state.contextMenu.items.find(item => item.action === 'inspect')?.title).toContain('Inspect updated');
		expect(state.contextMenu.items.some(item => item.action === 'menuBack')).toBe(false);
		cleanup();
		store.dispose();
	});

	it('closes the menu before dispatching closeable actions', async () => {
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		let menuWasOpenWhenActionDispatched: boolean | undefined;

		(events.dispatch as unknown as MockInstance).mockImplementation(action => {
			if (action === 'contributedAction') {
				menuWasOpenWhenActionDispatched = state.contextMenu.open;
			}
		});

		const items = createMenuRegistry();
		items.registerItem('mainMenu', () => ({
			title: 'Contributed action',
			action: 'contributedAction',
			payload: { blockId: 42 },
			close: true,
		}));
		registerContextMenuHandlers(store, events, items);

		const onCalls = (events.on as unknown as MockInstance).mock.calls;
		const onContextMenu = onCalls.find(call => call[0] === 'contextmenu')![1];

		await onContextMenu({ x: 100, y: 112 });

		const index = state.contextMenu.items.findIndex(item => item.action === 'contributedAction');

		const activate = (events.on as unknown as MockInstance).mock.calls.find(
			call => call[0] === 'activateContextMenuItem'
		)![1];
		activate({ index, x: 100, y: 112 });

		expect(menuWasOpenWhenActionDispatched).toBe(false);
		expect(events.dispatch).toHaveBeenCalledWith('contributedAction', { blockId: 42, x: 100, y: 112 });
	});
	it('retains raw contributed labels and the requested world anchor', async () => {
		const state = createMockState({ viewport: { x: 24, y: 48 } });
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const registry = createMenuRegistry();
		const item = { title: 'Inspect', action: 'inspect', close: false };
		registry.registerItem('mainMenu', () => item);
		const dispose = registerContextMenuHandlers(store, events, registry);
		await vi
			.mocked(events.on)
			.mock.calls.find(([name]) => name === 'contextmenu')![1]({ x: 100, y: 112 });
		expect(state.contextMenu).toMatchObject({ open: true, x: 124, y: 160 });
		expect(state.contextMenu.items.at(-1)).toBe(item);
		dispose();
		store.dispose();
	});
	it('keeps section headings, disabled items, and dividers inactive', () => {
		const state = createMockState();
		const store = createStateManager(state);
		const events = createMockEventDispatcherWithVitest();
		const dispose = registerContextMenuHandlers(store, events, createMenuRegistry());
		state.contextMenu.open = true;
		state.contextMenu.items = [
			{ title: 'Actions', isSectionTitle: true },
			{ title: 'Unavailable', disabled: true },
			{ divider: true },
		];
		const activate = vi.mocked(events.on).mock.calls.find(([name]) => name === 'activateContextMenuItem')![1];
		activate({ index: 0, x: 12, y: 16 });
		activate({ index: 1, x: 12, y: 32 });
		activate({ index: 2, x: 12, y: 48 });
		expect(events.dispatch).not.toHaveBeenCalled();
		expect(state.contextMenu.open).toBe(true);
		dispose();
		store.dispose();
	});
});
