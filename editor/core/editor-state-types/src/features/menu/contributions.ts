import type { ContextMenuItem, EditorCodeBlock, MenuGenerator, State } from '../../index';

interface EditorMenuItemContexts {
	mainMenu: { state: State };
	codeBlockMenu: {
		state: State;
		/** The block the menu was opened for, independently of the current selection. */
		codeBlock: EditorCodeBlock;
	};
}

export type EditorMenuItemSlot = keyof EditorMenuItemContexts;
export type EditorMenuItemContext<Menu extends EditorMenuItemSlot> = EditorMenuItemContexts[Menu];
export type EditorMenuItemProvider<Menu extends EditorMenuItemSlot> = (
	context: EditorMenuItemContext<Menu>
) => ContextMenuItem | undefined;

export interface EditorMenuRegistry {
	/** Register a complete menu addressed by a submenu row or an openSubMenu request. */
	registerMenu: <Payload = unknown>(menu: string, generator: MenuGenerator<Payload>) => () => void;
	/** Derive an item each time the menu opens; return undefined to omit it. */
	registerItem: <Menu extends EditorMenuItemSlot>(menu: Menu, provider: EditorMenuItemProvider<Menu>) => () => void;
}
