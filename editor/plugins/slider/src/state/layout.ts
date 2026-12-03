import type { EditorPluginContext } from '@8f4e/editor-core';
import { matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, prepareDeclarationRead, resolveMemoryAddress } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry, LayoutGap, State } from '@8f4e/editor-state-types';
import type { SliderDirectiveData } from '../helpers/data';
import { createSliderDirectiveData } from '../helpers/data';
import type { Slider } from '../types';

function resolveSliderLayout(
	slider: SliderDirectiveData,
	gap: LayoutGap,
	graphicData: EditorCodeBlock,
	state: State,
	sliders: Slider[]
): void {
	if (!graphicData.name) {
		return;
	}

	const memory = resolveMemoryAddress(state, getCodeBlockMemoryScope(graphicData), slider.memoryId);

	if (!memory) {
		return;
	}

	const read = prepareDeclarationRead(memory.memory);
	const { valueType, isInteger } = read.spec;
	const min = slider.min ?? 0;
	const max = slider.max ?? (isInteger ? 127 : 1);

	sliders.push({
		moduleId: memory.target.moduleId,
		width: graphicData.width - (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
		height: state.viewport.hGrid * gap.heightInRows,
		x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
		y: gap.startGridRow * state.viewport.hGrid,
		memoryName: memory.memory.name!,
		target: { byteAddress: memory.memory.byteAddress, valueType },
		read,
		min,
		max,
		step: slider.step,
	});
}

export function registerSliderPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	slidersByBlock: WeakMap<EditorCodeBlock, Slider[]>
): () => void {
	const contribution = layout.createContribution();
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		request: ({ codeBlock }) => {
			const items = matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'slider' }]).flatMap(directive => {
				const data = createSliderDirectiveData(directive.args, directive.sourceLineIndex);
				return data ? [data] : [];
			});
			contribution.update(codeBlock, {
				gaps: items.map(data => ({ sourceLineIndex: data.sourceLineIndex, heightInRows: 2 })),
			});
			return items;
		},
		settled: ({ codeBlock, state }, items = []) => {
			const widgets: Slider[] = [];
			slidersByBlock.set(codeBlock, widgets);
			items.forEach((data, index) => {
				const gap = contribution.getGap(codeBlock, index);
				if (gap) resolveSliderLayout(data, gap, codeBlock, state, widgets);
			});
		},
	});
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
