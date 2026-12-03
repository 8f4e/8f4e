import type { EditorPluginContext } from '@8f4e/editor-core';
import { displayRowToGridRow, matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import {
	coerceToMemoryValue,
	getCodeBlockMemoryScope,
	type PreparedNumericRead,
	prepareDeclarationRead,
	resolveMemoryAddress,
} from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry, MemoryWriteTarget } from '@8f4e/editor-state-types';
import { createSwitchDirectiveData } from './data';

export interface SwitchWidget {
	x: number;
	y: number;
	width: number;
	height: number;
	read: PreparedNumericRead;
	target: MemoryWriteTarget;
	offValue: number;
	onValue: number;
}

export function registerSwitchPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	widgets: WeakMap<EditorCodeBlock, SwitchWidget[]>
): () => void {
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		settled: ({ codeBlock: graphicData, state }) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'switch' }]).flatMap(directive => {
				const data = createSwitchDirectiveData(directive.args, directive.sourceLineIndex);
				return data ? [data] : [];
			});
			widgets.set(graphicData, []);
			items.forEach(data => {
				const memory = resolveMemoryAddress(state, getCodeBlockMemoryScope(graphicData), data.id)?.memory;
				if (!memory) return;
				const read = prepareDeclarationRead(memory);
				const { valueType } = read.spec;
				const row = graphicData.displayModel.sourceLineIndexToDisplayRow[data.lineNumber] ?? data.lineNumber;
				widgets.get(graphicData)!.push({
					width: state.viewport.vGrid * 4,
					height: state.viewport.hGrid,
					x: graphicData.width - 4 * state.viewport.vGrid,
					y: displayRowToGridRow(row, graphicData.gaps) * state.viewport.hGrid,
					read,
					target: { byteAddress: memory.byteAddress, valueType },
					offValue: coerceToMemoryValue(data.offValue, valueType),
					onValue: coerceToMemoryValue(data.onValue, valueType),
				});
			});
		},
	});
	return unsubscribe;
}
