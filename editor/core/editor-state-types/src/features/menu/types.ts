/**
 * Types for menu feature - context menus and menu generation.
 */

import type { State } from '../../index';
import type { Position } from '../../shared/types';

type SelectableMenuItem = {
	title: string;
	disabled?: never;
	divider?: never;
	isSectionTitle?: never;
} & (
	| { action: string; close?: boolean; payload?: Record<string, unknown>; submenu?: never }
	| { submenu: MenuStackEntry; action?: never; close?: never; payload?: never }
);

type PassiveMenuItem = (
	| { title: string; disabled: true; divider?: never; isSectionTitle?: never }
	| { title?: never; disabled?: never; divider: true; isSectionTitle?: never }
	| { title: string; disabled?: never; divider?: never; isSectionTitle: true }
) & { action?: never; close?: never; payload?: never; submenu?: never };

/** Selectable rows dispatch an action or open a registered submenu. */
export type ContextMenuItem = SelectableMenuItem | PassiveMenuItem;

/** Generates a complete menu from current state and its caller-owned payload. */
export type MenuGenerator<Payload = unknown> = (
	state: State,
	payload: Payload
) => ContextMenuItem[] | Promise<ContextMenuItem[]>;

export interface MenuStackEntry {
	menu: string;
	payload?: unknown;
}

/**
 * Context menu position is stored in editor/world coordinates so it tracks viewport movement.
 */
export interface ContextMenu extends Position {
	items: ContextMenuItem[];
	open: boolean;
	menuStack: MenuStackEntry[];
}

/** Activate a raw item using an index resolved by a menu presentation. Coordinates are viewport-relative. */
export interface ActivateContextMenuItemEvent extends Position {
	index: number;
}
