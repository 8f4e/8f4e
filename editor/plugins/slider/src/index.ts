import { createMemoryViewManager, type EditorPlugin, type MemoryRef } from '@8f4e/editor-core';
import { applyCodeBlockSourceEdits } from '@8f4e/editor-state';
import { readNumericValue } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, MemoryWriter } from '@8f4e/editor-state-types';
import { drawSliders } from './drawer/draw';
import { getSliderDefaultEdits } from './helpers/saveDefaults';
import { registerSliderInteraction } from './state/interaction';
import { registerSliderPreparation } from './state/layout';
import type { Slider } from './types';

const saveAction = 'saveSliderValuesToCode';

export function createSliderPlugin({
	getMemory,
	writeMemory,
}: {
	getMemory: () => MemoryRef | null;
	writeMemory: MemoryWriter;
}): EditorPlugin {
	return {
		id: 'slider',
		setup: ({ store, events, menus, layout, renderRegistry }) => {
			const state = store.getState();
			const liveMemory = createMemoryViewManager(new ArrayBuffer(0));
			const slidersByBlock = new WeakMap<EditorCodeBlock, Slider[]>();
			const preparation = registerSliderPreparation(store, layout, slidersByBlock);
			const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock, memoryViews }) => {
				drawSliders(draw, state, slidersByBlock.get(codeBlock) ?? [], memoryViews);
			});
			const unregisterInteraction = registerSliderInteraction(
				store,
				events,
				slidersByBlock,
				writeMemory,
				slider => {
					const memory = getMemory();
					if (!memory) return;
					liveMemory.updateMemoryViews(memory);
					return readNumericValue(slider.read, liveMemory.memoryViews);
				},
				preparation.ownsFocusTarget
			);
			const unregisterMenuItem = menus.registerItem('codeBlockMenu', ({ state, codeBlock }) => {
				if (state.editorMode !== 'edit' || codeBlock.readOnly || !slidersByBlock.get(codeBlock)?.length) return;
				const title = 'Save slider values to code';
				if (!getMemory()) return { title, disabled: true };
				return {
					title,
					action: saveAction,
					payload: { codeBlock },
					close: true,
				};
			});
			const onSave = ({
				codeBlock = state.project.activeLevel.selectedBlock,
			}: {
				codeBlock?: EditorCodeBlock;
			} = {}) => {
				if (state.editorMode !== 'edit' || !codeBlock) return;
				const memory = getMemory();
				if (!memory) return;
				liveMemory.updateMemoryViews(memory);
				const edits = getSliderDefaultEdits(state, slidersByBlock.get(codeBlock) ?? [], liveMemory.memoryViews);
				applyCodeBlockSourceEdits(store, edits);
			};
			events.on(saveAction, onSave);
			return () => {
				events.off(saveAction, onSave);
				unregisterMenuItem();
				unregisterInteraction();
				unregisterDrawer();
				preparation.dispose();
			};
		},
	};
}
