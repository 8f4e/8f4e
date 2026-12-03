import type { EditorPluginContext } from '@8f4e/editor-core';
import { matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, prepareBuffer } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry } from '@8f4e/editor-state-types';
import { createBarsDirectiveData } from '../helpers/data';
import type { Bars } from '../types';

export function registerBarsPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	barsByBlock: WeakMap<EditorCodeBlock, Bars[]>
): () => void {
	const contribution = layout.createContribution();
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		request: ({ codeBlock: graphicData }) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'bars' }]).flatMap(directive => {
				const data = createBarsDirectiveData(directive.args, directive.sourceLineIndex);
				return data ? [data] : [];
			});
			contribution.update(graphicData, {
				gaps: items.map(data => ({ sourceLineIndex: data.lineNumber, heightInRows: 8 })),
			});
			return items;
		},
		settled: ({ codeBlock: graphicData, state }, items = []) => {
			barsByBlock.set(graphicData, []);
			items.forEach((data, index) => {
				const gap = contribution.getGap(graphicData, index);
				if (!gap) return;
				const scope = getCodeBlockMemoryScope(graphicData);
				const buffer = prepareBuffer(state, scope, data.startAddressMemoryId, data.length);
				if (!buffer) return;
				const valueSpec = buffer.samples.spec;

				const width = graphicData.width - (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid;
				const minValue = data.minValueOverride ?? valueSpec.minValue;
				const maxValue = data.maxValueOverride ?? valueSpec.maxValue;

				barsByBlock.get(graphicData)!.push({
					width,
					height: state.viewport.hGrid * gap.heightInRows,
					x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
					y: gap.startGridRow * state.viewport.hGrid,
					inverseValueRange: maxValue === minValue ? 0 : 1 / (maxValue - minValue),
					buffer,
					minValue,
				});
			});
		},
	});
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
