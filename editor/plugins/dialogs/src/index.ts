import type { EditorPlugin } from '@8f4e/editor-core';
import type { ActivateDialogButtonEvent, InternalPointerEvent, Position } from '@8f4e/editor-state-types';
import drawDialog from './drawDialog';
import layoutDialog from './layoutDialog';
import type { DialogLayout } from './types';

/** Resolve a visible button's current viewport-relative click target without activating it. */
export type DialogButtonTargetResolver = (dialogId: string, buttonTitle: string) => Position | undefined;

export function createDialogsPlugin({
	registerButtonTargetResolver,
}: {
	registerButtonTargetResolver?: (resolve: DialogButtonTargetResolver) => () => void;
} = {}): EditorPlugin {
	return {
		id: 'dialogs',
		setup: ({ store, events, renderRegistry }) => {
			const state = store.getState();
			let layout: DialogLayout | undefined;
			const updateLayout = () => {
				const dialog = state.dialogStack.at(-1);
				layout = dialog ? layoutDialog(dialog, state.viewport) : undefined;
			};
			const findButton = ({ x, y }: InternalPointerEvent) => {
				const current = layout;
				return (
					current?.buttons.findIndex(
						button =>
							x >= current.x + button.x &&
							x < current.x + button.x + button.width &&
							y >= current.y + button.y &&
							y < current.y + button.y + button.height
					) ?? -1
				);
			};
			const onPointerDown = (event: InternalPointerEvent) => {
				const buttonIndex = findButton(event);
				if (!layout || buttonIndex === -1) return;
				events.dispatch('activateDialogButton', { id: layout.id, buttonIndex } satisfies ActivateDialogButtonEvent);
			};
			const unregisterDrawer = renderRegistry.registerModalOverlay(({ draw, state }) => {
				if (layout) drawDialog(draw, state, layout);
			});
			store.subscribe('dialogStack', updateLayout);
			events.on('resize', updateLayout);
			events.on('gridSizeChanged', updateLayout);
			events.on('dialogPointerDown', onPointerDown);
			updateLayout();
			const unregisterButtonTargetResolver = registerButtonTargetResolver?.((dialogId, title) => {
				const dialog = state.dialogStack.at(-1);
				if (dialog?.id !== dialogId || layout?.id !== dialogId) return;
				const button = layout.buttons[dialog.buttons.findIndex(button => button.title === title)];
				if (!button) return;
				return { x: layout.x + button.x + button.width / 2, y: layout.y + button.y + button.height / 2 };
			});
			return () => {
				unregisterButtonTargetResolver?.();
				unregisterDrawer();
				store.unsubscribe('dialogStack', updateLayout);
				events.off('resize', updateLayout);
				events.off('gridSizeChanged', updateLayout);
				events.off('dialogPointerDown', onPointerDown);
				layout = undefined;
			};
		},
	};
}

export const dialogsPlugin = createDialogsPlugin();
