import type { EditorPluginContext } from '@8f4e/editor-core';
import { displayRowToGridRow, matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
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
	const unsubscribe = subscribeToBlockPreparation(
		store,
		layout,
		'compiler.result',
		({ codeBlock: graphicData, state }, reason) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'bars' }]).flatMap(directive => {
				const data = createBarsDirectiveData(directive.args, directive.sourceLineIndex);
				return data ? [data] : [];
			});
			if (reason === 'layout') {
				contribution.update(graphicData, {
					verticalSpaceAfterSourceLine: items.map(data => ({ sourceLineIndex: data.lineNumber, heightInRows: 8 })),
				});
			}
			barsByBlock.set(graphicData, []);
			items.forEach(data => {
				const scope = getCodeBlockMemoryScope(graphicData);
				const buffer = prepareBuffer(state, scope, data.startAddressMemoryId, data.length);
				if (!buffer) return;
				const valueSpec = buffer.samples.spec;

				const displayRow = graphicData.displayModel.sourceLineIndexToDisplayRow[data.lineNumber] ?? data.lineNumber;
				const width = graphicData.width - (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid;
				const minValue = data.minValueOverride ?? valueSpec.minValue;
				const maxValue = data.maxValueOverride ?? valueSpec.maxValue;

				barsByBlock.get(graphicData)!.push({
					width,
					height: state.viewport.hGrid * 8,
					x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
					y: (displayRowToGridRow(displayRow, graphicData.gaps) + 1) * state.viewport.hGrid,
					inverseValueRange: maxValue === minValue ? 0 : 1 / (maxValue - minValue),
					buffer,
					minValue,
				});
			});
		}
	);
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
