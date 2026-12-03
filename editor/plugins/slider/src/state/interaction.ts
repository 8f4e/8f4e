import type { EditorPluginContext } from '@8f4e/editor-core';
import { claimGapFocus } from '@8f4e/editor-state';
import type {
	CodeBlockPointerDownEvent,
	EditorCodeBlock,
	EventDispatcher,
	FocusedGapKeyDownEvent,
	GapFocusHandle,
	InternalPointerEvent,
	MemoryWriter,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { steppedValue } from '../helpers/steppedValue';
import type { Slider } from '../types';

interface ActiveSlider {
	slider: Slider;
	codeBlock: EditorCodeBlock;
}

export function registerSliderInteraction(
	store: EditorPluginContext['store'],
	events: EventDispatcher,
	slidersByBlock: WeakMap<EditorCodeBlock, Slider[]>,
	writeMemory: MemoryWriter,
	readValue: (slider: Slider) => number | undefined,
	ownsFocusTarget: (block: EditorCodeBlock, target: GapFocusHandle) => boolean
): () => void {
	const state = store.getState();
	let activeSlider: ActiveSlider | null = null;

	const writeSliderValue = (slider: Slider, value: number) => {
		const lowerBound = Math.min(slider.min, slider.max);
		const upperBound = Math.max(slider.min, slider.max);
		writeMemory(slider.target, Math.max(lowerBound, Math.min(upperBound, value)));
	};

	const updateSliderValue = ({ slider, codeBlock }: ActiveSlider, x: number) => {
		const relativeX = x - (codeBlock.x + slider.x - state.viewport.x);
		const normalizedValue = Math.max(0, Math.min(1, relativeX / slider.width));

		const value = slider.min + normalizedValue * (slider.max - slider.min);
		writeSliderValue(
			slider,
			slider.step === undefined ? value : steppedValue(slider.min, slider.max, slider.step, value)
		);
	};

	const onFocusedGapKeyDown = (event: FocusedGapKeyDownEvent) => {
		if (!ownsFocusTarget(event.codeBlock, event.focusTarget)) return;
		if (event.key === 'Escape') {
			event.leaveFocus();
			return;
		}
		if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
			event.leaveFocus(event.key === 'ArrowUp' ? 'up' : 'down');
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight'))
			return;
		const slider = slidersByBlock.get(event.codeBlock)?.find(slider => slider.focusTarget === event.focusTarget);
		if (!slider) return;
		const value = readValue(slider);
		if (value === undefined || slider.min === slider.max) return;
		const range = slider.max - slider.min;
		const move = event.key === 'ArrowRight' ? 1 : -1;
		if (slider.step !== undefined) {
			writeSliderValue(slider, steppedValue(slider.min, slider.max, slider.step, value, move));
		} else {
			const step = slider.read.spec.isInteger ? 1 : Math.abs(range) / 100;
			writeSliderValue(slider, value + move * Math.sign(range) * step);
		}
	};

	const onCodeBlockPointerDown = (event: CodeBlockPointerDownEvent) => {
		const { x, y, codeBlock } = event;
		let slider = slidersByBlock
			.get(codeBlock)
			?.find(
				slider =>
					x >= codeBlock.x + slider.x - state.viewport.x &&
					x <= codeBlock.x + slider.x + slider.width - state.viewport.x &&
					y >= codeBlock.y + slider.y - state.viewport.y &&
					y < codeBlock.y + slider.y + slider.height - state.viewport.y
			);

		if (!slider) {
			return;
		}

		event.stopPropagation = true;
		if (state.editorMode === 'edit') {
			const focusTarget = slider.focusTarget;
			const selectionChanged = state.project.activeLevel.selectedBlock !== codeBlock;
			claimGapFocus(store, codeBlock, focusTarget);
			// Selecting the block may rebuild its widget geometry.
			if (selectionChanged) slider = slidersByBlock.get(codeBlock)!.find(widget => widget.focusTarget === focusTarget)!;
		}
		activeSlider = { slider, codeBlock };

		updateSliderValue(activeSlider, x);
	};

	const onPointerMove = (event: InternalPointerEvent) => {
		if (!activeSlider) {
			return;
		}

		updateSliderValue(activeSlider, event.x);
		event.stopPropagation = true;
	};

	const onPointerUp = () => {
		activeSlider = null;
	};

	events.on('codeBlockPointerDown', onCodeBlockPointerDown, { capture: true, layer: INPUT_LAYERS.codeBlock });
	events.on('codeBlockPointerMove', onPointerMove, { capture: true, layer: INPUT_LAYERS.codeBlock });
	events.on('codeBlockPointerUp', onPointerUp, { layer: INPUT_LAYERS.codeBlock });
	events.on('focusedGapKeyDown', onFocusedGapKeyDown);

	return () => {
		events.off('codeBlockPointerDown', onCodeBlockPointerDown);
		events.off('codeBlockPointerMove', onPointerMove);
		events.off('codeBlockPointerUp', onPointerUp);
		events.off('focusedGapKeyDown', onFocusedGapKeyDown);
	};
}
