import type {
	CodeBlockPointerDownEvent,
	EditorCodeBlock,
	EventDispatcher,
	MemoryWriter,
	State,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import type { ButtonWidget } from '../types';

export function registerButtonInteraction(
	state: State,
	events: EventDispatcher,
	buttonsByBlock: WeakMap<EditorCodeBlock, ButtonWidget[]>,
	writeMemory: MemoryWriter
): () => void {
	let pressedButton: ButtonWidget | undefined;
	const release = () => {
		if (!pressedButton) return;
		const button = pressedButton;
		pressedButton = undefined;
		writeMemory(button.target, button.offValue);
	};
	const onPointerDown = (event: CodeBlockPointerDownEvent) => {
		const { x, y, codeBlock } = event;
		pressedButton = buttonsByBlock
			.get(codeBlock)
			?.find(
				button =>
					x >= codeBlock.x + button.x - state.viewport.x &&
					x <= codeBlock.x + button.x + button.width - state.viewport.x &&
					y >= codeBlock.y + button.y - state.viewport.y &&
					y <= codeBlock.y + button.y + button.height - state.viewport.y
			);
		if (!pressedButton) return;
		event.stopPropagation = true;
		writeMemory(pressedButton.target, pressedButton.onValue);
	};
	events.on('codeBlockPointerDown', onPointerDown, { capture: true, layer: INPUT_LAYERS.codeBlock });
	events.on('codeBlockPointerUp', release, { layer: INPUT_LAYERS.codeBlock });
	return () => {
		events.off('codeBlockPointerDown', onPointerDown);
		events.off('codeBlockPointerUp', release);
		release();
	};
}
