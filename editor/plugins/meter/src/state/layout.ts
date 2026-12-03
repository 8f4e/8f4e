import type { EditorPluginContext } from '@8f4e/editor-core';
import { matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import {
	getCodeBlockMemoryScope,
	getMemoryTargetAtSourceLine,
	prepareAddressedRead,
	prepareMemoryAccess,
	prepareNumericRead,
} from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry } from '@8f4e/editor-state-types';
import { createMeterDirectiveData } from '../helpers/data';
import type { Meter } from '../types';

const GREEN_START_FACTOR = 0.75;
const RED_THRESHOLD = 0.9;

export function registerMeterPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	metersByBlock: WeakMap<EditorCodeBlock, Meter[]>
): () => void {
	const contribution = layout.createContribution();
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		request: ({ codeBlock: graphicData, state }) => {
			const items = matchRuntimeDirectives(graphicData.parsedDirectives, [{ name: 'meter' }]).flatMap(directive => {
				const data = createMeterDirectiveData(directive.args, directive.sourceLineIndex);
				if (!data) return [];
				const declaration =
					data.memoryId === undefined ? getMemoryTargetAtSourceLine(state, graphicData, data.lineNumber) : undefined;
				if (data.memoryId === undefined && !declaration) return [];
				return [data];
			});
			contribution.update(graphicData, {
				gaps: items.map(data => ({ sourceLineIndex: data.lineNumber, heightInRows: 1 })),
			});
			return items;
		},
		settled: ({ codeBlock: graphicData, state }, items = []) => {
			const scope = getCodeBlockMemoryScope(graphicData);
			metersByBlock.set(graphicData, []);
			items.forEach((data, index) => {
				const gap = contribution.getGap(graphicData, index);
				if (!gap) return;
				const declaration =
					data.memoryId === undefined ? getMemoryTargetAtSourceLine(state, graphicData, data.lineNumber) : undefined;
				if (data.memoryId === undefined && !declaration) return;
				const access = declaration?.target
					? { target: declaration.target, options: {} }
					: prepareMemoryAccess(state, scope, data.memoryId);
				const read = access && (prepareAddressedRead(access) ?? prepareNumericRead(access));
				if (!read) return;
				const valueSpec = read.spec;

				const minValue = data.minValueOverride ?? valueSpec.minValue;
				const maxValue = data.maxValueOverride ?? valueSpec.maxValue;
				const width = graphicData.width - (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid;
				const isBipolar = minValue < 0 && maxValue > 0;
				const amplitudeLimit = isBipolar ? Math.max(Math.abs(minValue), Math.abs(maxValue)) : 0;
				const inverseValueRange = maxValue === minValue ? 0 : 1 / (maxValue - minValue);
				const greenEndX = Math.floor(width * RED_THRESHOLD * GREEN_START_FACTOR);
				const yellowEndX = Math.floor(width * RED_THRESHOLD);
				const overloadMarkerWidth = Math.min(state.viewport.vGrid, width);

				metersByBlock.get(graphicData)!.push({
					width,
					height: state.viewport.hGrid * gap.heightInRows,
					x: (graphicData.lineNumberColumnWidth + 2) * state.viewport.vGrid,
					y: gap.startGridRow * state.viewport.hGrid,
					isBipolar,
					amplitudeLimit,
					inverseValueRange,
					greenEndX,
					yellowEndX,
					overloadMarkerX: width - overloadMarkerWidth,
					overloadMarkerWidth,
					read,
					minValue,
					maxValue,
				});
			});
		},
	});
	return () => {
		unsubscribe();
		contribution.dispose();
	};
}
