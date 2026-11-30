import type { EditorPlugin } from '@8f4e/editor-core';
import type { ActivateContextMenuItemEvent, InternalPointerEvent } from '@8f4e/editor-state-types';
import drawMenu from './drawMenu';
import layoutMenu, { projectMenuAnchor } from './layoutMenu';

export const contextMenuPlugin: EditorPlugin = {
	id: 'context-menu',
	setup: ({ store, events, renderRegistry }) => {
		const state = store.getState();
		let layout: ReturnType<typeof layoutMenu> | undefined;
		let highlighted = 0;
		const updateLayout = () => {
			layout =
				state.contextMenu.open && state.contextMenu.items.length
					? layoutMenu(state.contextMenu, state.viewport)
					: undefined;
		};
		const updateMenu = () => {
			highlighted = 0;
			updateLayout();
		};
		const findItem = ({ x, y }: InternalPointerEvent) => {
			if (!layout || x < layout.x || x >= layout.x + layout.width || y < layout.y || y >= layout.y + layout.height)
				return -1;
			return Math.floor((y - layout.y) / layout.rowHeight);
		};
		const onPointerMove = (event: InternalPointerEvent) => {
			highlighted = findItem(event);
		};
		const onPointerDown = (event: InternalPointerEvent) => {
			const index = findItem(event);
			const item = state.contextMenu.items[index];
			if (index === -1) events.dispatch('closeContextMenu');
			else if (item?.action || item?.submenu)
				events.dispatch('activateContextMenuItem', {
					index,
					x: event.x,
					y: event.y,
				} satisfies ActivateContextMenuItemEvent);
		};
		const unregisterDrawer = renderRegistry.registerContextMenuOverlay(({ draw, viewport }) => {
			if (!layout) return;
			const displayedLayout =
				viewport.x === state.viewport.x && viewport.y === state.viewport.y
					? layout
					: { ...layout, ...projectMenuAnchor(state.contextMenu, viewport, layout.width, layout.height) };
			drawMenu(draw, state.contextMenu.items, displayedLayout, highlighted);
		});
		store.subscribe('contextMenu', updateMenu);
		events.on('resize', updateLayout);
		events.on('gridSizeChanged', updateLayout);
		events.on('viewportChanged', updateLayout);
		events.on('contextMenuPointerMove', onPointerMove);
		events.on('contextMenuPointerDown', onPointerDown);
		updateLayout();
		return () => {
			unregisterDrawer();
			store.unsubscribe('contextMenu', updateMenu);
			events.off('resize', updateLayout);
			events.off('gridSizeChanged', updateLayout);
			events.off('viewportChanged', updateLayout);
			events.off('contextMenuPointerMove', onPointerMove);
			events.off('contextMenuPointerDown', onPointerDown);
		};
	},
};
