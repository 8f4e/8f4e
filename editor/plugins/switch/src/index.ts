import { createMemoryViewManager, type EditorPlugin, type MemoryRef } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { readNumericValue } from '@8f4e/editor-state/memory';
import type { CodeBlockPointerDownEvent, EditorCodeBlock, MemoryWriter } from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import { registerSwitchPreparation, type SwitchWidget } from './layout';

const ON_LABEL = textToGlyphIds('[ |]');
const OFF_LABEL = textToGlyphIds('[| ]');
const INVALID_LABEL = textToGlyphIds('[__]');

function storedValue(control: SwitchWidget, value: number): number {
	return control.target.valueType === 'float32' ? Math.fround(value) : value;
}

export function createSwitchPlugin({
	getMemory,
	writeMemory,
}: {
	getMemory: () => MemoryRef | null;
	writeMemory: MemoryWriter;
}): EditorPlugin {
	return {
		id: 'switch',
		setup: ({ store, events, layout, renderRegistry }) => {
			const state = store.getState();
			const liveMemory = createMemoryViewManager(new ArrayBuffer(0));
			const widgets = new WeakMap<EditorCodeBlock, SwitchWidget[]>();
			const unregisterPreparation = registerSwitchPreparation(store, layout, widgets);
			const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock, memoryViews }) => {
				for (const control of widgets.get(codeBlock) ?? []) {
					const value = readNumericValue(control.read, memoryViews);
					const isOn = value === storedValue(control, control.onValue);
					if (isOn || value === storedValue(control, control.offValue)) {
						const knobX = control.x + state.viewport.vGrid * (isOn ? 2 : 1);
						draw.drawFill(control.x, control.y, PALETTE_INDICES.accentSurface, control.width, control.height);
						draw.drawFill(knobX, control.y, PALETTE_INDICES.lightBase, state.viewport.vGrid, control.height);
						draw.drawGlyphs(control.x, control.y, isOn ? ON_LABEL : OFF_LABEL, PALETTE_INDICES.darkBase);
					} else {
						draw.drawGlyphs(control.x, control.y, INVALID_LABEL, PALETTE_INDICES.secondaryBase);
					}
				}
			});
			const onPointerDown = (event: CodeBlockPointerDownEvent) => {
				const { x, y, codeBlock } = event;
				const control = widgets
					.get(codeBlock)
					?.find(
						control =>
							x >= codeBlock.x + control.x - state.viewport.x &&
							x <= codeBlock.x + control.x + control.width - state.viewport.x &&
							y >= codeBlock.y + control.y - state.viewport.y &&
							y <= codeBlock.y + control.y + control.height - state.viewport.y
					);
				if (!control) return;
				event.stopPropagation = true;
				const memory = getMemory();
				if (!memory) return;
				liveMemory.updateMemoryViews(memory);
				const value = readNumericValue(control.read, liveMemory.memoryViews);
				if (value === undefined) return;
				writeMemory(
					control.target,
					value === storedValue(control, control.offValue) ? control.onValue : control.offValue
				);
			};
			events.on('codeBlockPointerDown', onPointerDown, { capture: true, layer: INPUT_LAYERS.codeBlock });
			return () => {
				events.off('codeBlockPointerDown', onPointerDown);
				unregisterDrawer();
				unregisterPreparation();
			};
		},
	};
}
