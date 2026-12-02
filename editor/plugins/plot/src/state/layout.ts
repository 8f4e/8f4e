import type { EditorPluginContext } from '@8f4e/editor-core';
import { displayRowToGridRow, matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, prepareBuffer } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry } from '@8f4e/editor-state-types';
import { createPlotDirectiveData } from '../helpers/data';
import type { Plot } from '../types';

export function registerPlotPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	plotsByBlock: WeakMap<EditorCodeBlock, Plot[]>
): () => void {
	const contribution = layout.createContribution();
	const unsubscribe = subscribeToBlockPreparation(
		store,
		layout,
		'compiler.result',
		({ codeBlock: graphicData, state }, reason) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'plot' }]).flatMap(directive => {
				const data = createPlotDirectiveData(directive.args, directive.sourceLineIndex);
				return data ? [data] : [];
			});
			if (reason === 'layout') {
				contribution.update(graphicData, {
					verticalSpaceAfterSourceLine: items.map(data => ({ sourceLineIndex: data.lineNumber, heightInRows: 8 })),
				});
			}
			plotsByBlock.set(graphicData, []);
			items.forEach(data => {
				const scope = getCodeBlockMemoryScope(graphicData);
				const buffer = prepareBuffer(state, scope, data.startAddressMemoryId, data.length);
				if (!buffer) return;
				const valueSpec = buffer.samples.spec;

				const displayRow = graphicData.displayModel.sourceLineIndexToDisplayRow[data.lineNumber] ?? data.lineNumber;

				plotsByBlock.get(graphicData)!.push({
					x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
					y: (displayRowToGridRow(displayRow, graphicData.gaps) + 1) * state.viewport.hGrid,
					width: graphicData.width - state.viewport.hGrid * 2,
					height: state.viewport.hGrid * 8,
					buffer,
					minValue: data.minValueOverride ?? valueSpec.minValue,
					maxValue: data.maxValueOverride ?? valueSpec.maxValue,
				});
			});
		}
	);
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
