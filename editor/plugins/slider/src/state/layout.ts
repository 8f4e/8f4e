import type { EditorPluginContext } from '@8f4e/editor-core';
import { displayRowToGridRow, matchEditorDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, getMemoryValueSpec, resolveMemoryAddress } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry, State } from '@8f4e/editor-state-types';
import type { SliderDirectiveData } from '../helpers/data';
import { createSliderDirectiveData } from '../helpers/data';
import type { Slider } from '../types';

function resolveSliderLayout(
	slider: SliderDirectiveData,
	graphicData: EditorCodeBlock,
	state: State,
	sliders: Slider[]
): void {
	if (!graphicData.name) {
		return;
	}

	const displayRow = graphicData.displayModel.sourceLineIndexToDisplayRow[slider.sourceLineIndex];
	if (displayRow === undefined) {
		return;
	}

	const memory = resolveMemoryAddress(state, getCodeBlockMemoryScope(graphicData), slider.memoryId);

	if (!memory) {
		return;
	}

	const { valueType, elementByteSize, isInteger } = getMemoryValueSpec(memory.memory);
	const min = slider.min ?? 0;
	const max = slider.max ?? (isInteger ? 127 : 1);

	sliders.push({
		moduleId: memory.target.moduleId,
		width: graphicData.width - (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
		height: state.viewport.hGrid * 2,
		x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
		y: (displayRowToGridRow(displayRow, graphicData.gaps) + 1) * state.viewport.hGrid,
		memoryName: memory.memory.name!,
		target: { byteAddress: memory.memory.byteAddress, valueType },
		elementByteSize,
		isInteger,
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
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', ({ codeBlock, state }, reason) => {
		const items = matchEditorDirectives(codeBlock.parsedDirectives, [{ name: 'slider' }]).flatMap(directive => {
			const data = createSliderDirectiveData(directive.args, directive.sourceLineIndex);
			return data ? [data] : [];
		});
		if (reason === 'layout') {
			contribution.update(codeBlock, {
				verticalSpaceAfterSourceLine: items.map(data => ({ sourceLineIndex: data.sourceLineIndex, heightInRows: 2 })),
			});
		}
		const widgets: Slider[] = [];
		slidersByBlock.set(codeBlock, widgets);
		for (const data of items) resolveSliderLayout(data, codeBlock, state, widgets);
	});
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
