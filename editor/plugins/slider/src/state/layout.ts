import type { EditorPluginContext } from '@8f4e/editor-core';
import { matchRuntimeDirectives, subscribeToBlockPreparation } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, prepareDeclarationRead, resolveMemoryAddress } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, EditorLayoutRegistry, GapFocusHandle, LayoutGap, State } from '@8f4e/editor-state-types';
import type { SliderDirectiveData } from '../helpers/data';
import { createSliderDirectiveData } from '../helpers/data';
import type { Slider } from '../types';

type FocusableSliderData = SliderDirectiveData & { focusTarget: GapFocusHandle };

function resolveSliderLayout(
	slider: FocusableSliderData,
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
		focusTarget: slider.focusTarget,
	});
}

export function registerSliderPreparation(
	store: EditorPluginContext['store'],
	layout: EditorLayoutRegistry,
	slidersByBlock: WeakMap<EditorCodeBlock, Slider[]>
) {
	const contribution = layout.createContribution();
	const handlesByBlock = new WeakMap<EditorCodeBlock, Map<string, GapFocusHandle[]>>();
	const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
		request: ({ codeBlock }) => {
			const previous = handlesByBlock.get(codeBlock);
			const next = new Map<string, GapFocusHandle[]>();
			const items = matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'slider' }]).flatMap(directive => {
				const data = createSliderDirectiveData(directive.args, directive.sourceLineIndex);
				if (!data) return [];
				let handles = next.get(data.memoryId);
				if (!handles) {
					handles = [];
					next.set(data.memoryId, handles);
				}
				const focusTarget = previous?.get(data.memoryId)?.[handles.length] ?? Symbol('slider');
				handles.push(focusTarget);
				return [{ ...data, focusTarget }];
			});
			handlesByBlock.set(codeBlock, next);
			contribution.update(codeBlock, {
				gaps: items.map(data => ({
					sourceLineIndex: data.sourceLineIndex,
					heightInRows: 2,
					focusTarget: data.focusTarget,
				})),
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
	return {
		ownsFocusTarget: (block: EditorCodeBlock, target: GapFocusHandle) => {
			for (const handles of handlesByBlock.get(block)?.values() ?? []) {
				if (handles.includes(target)) return true;
			}
			return false;
		},
		dispose: () => {
			unsubscribe();
			contribution.dispose();
		},
	};
}
