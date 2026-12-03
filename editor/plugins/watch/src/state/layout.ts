import type { EditorPluginContext } from '@8f4e/editor-core';
import {
	displayRowToGridRow,
	getVisualLineWidth,
	matchRuntimeDirectives,
	subscribeToBlockPreparation,
} from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, getMemoryTargetAtSourceLine } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry } from '@8f4e/editor-state-types';
import { createWatchDirectiveData } from '../helpers/data';
import { prepareWatchDisplay } from '../helpers/prepareDisplay';
import type { WatchValue } from '../types';

export function registerWatchPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	watchesByBlock: WeakMap<EditorCodeBlock, WatchValue[]>
): () => void {
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		settled: ({ codeBlock: graphicData, state }) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'watch', aliases: ['w'] }])
				.map(directive => createWatchDirectiveData(directive.args, directive.sourceLineIndex))
				.filter(data => data !== undefined);
			watchesByBlock.set(graphicData, []);
			const scope = getCodeBlockMemoryScope(graphicData);
			items.forEach(data => {
				const inlineTarget =
					data.target.kind === 'inline' || data.target.kind === 'inline-end'
						? getMemoryTargetAtSourceLine(state, graphicData, data.lineNumber)?.target
						: undefined;
				const display = prepareWatchDisplay(state, scope, data.target, inlineTarget);
				if (!display) return;

				const displayRow = graphicData.displayModel.sourceLineIndexToDisplayRow[data.lineNumber] ?? data.lineNumber;
				const tabStopsByLine = graphicData.tabStopsByLine;
				const visualLineWidth = getVisualLineWidth(
					graphicData.code[data.lineNumber] || '',
					tabStopsByLine[data.lineNumber] || []
				);

				watchesByBlock.get(graphicData)!.push({
					x: state.viewport.vGrid * (3 + graphicData.lineNumberColumnWidth + visualLineWidth),
					y: displayRowToGridRow(displayRow, graphicData.gaps) * state.viewport.hGrid,
					display,
					displayFormat: data.displayFormat,
				});
			});
		},
	});
	return unsubscribe;
}
