import {
	displayRowToGridRow,
	getCallablePorts,
	getCompiledFunctionForCodeBlock,
	getCompiledModuleForCodeBlock,
} from '@8f4e/editor-state';
import { getProjectGroupMemoryExposures } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import type { PlannedMemoryDeclaration } from '@8f4e/language-spec';
import type { ConnectorWidgets } from '../types';
import { isInputMemoryDeclaration, isOutputMemoryDeclaration } from './connectors/memoryDeclarations';

/** Place callable and memory connectors on their settled declaration rows. */
export default function deriveConnectors(codeBlock: EditorCodeBlock, state: State): ConnectorWidgets {
	const widgets: ConnectorWidgets = { inputs: [], outputs: [] };
	if (!codeBlock.name) return widgets;

	const width = state.viewport.vGrid * 3;
	const height = state.viewport.hGrid;
	const callable = getCallablePorts(codeBlock, state);
	for (const port of callable.inputs)
		widgets.inputs.push({ kind: 'callable', x: 0, y: displayRowToGridRow(port.lineNumber, codeBlock.gaps) * height });
	for (const port of callable.outputs)
		widgets.outputs.push({
			kind: 'callable',
			x: codeBlock.width - width,
			y: displayRowToGridRow(port.lineNumber, codeBlock.gaps) * height,
		});
	const isProjectGroup = codeBlock.childLevel !== undefined;
	const addConnector = (memory: PlannedMemoryDeclaration, row: number) => {
		if (memory.pointerDepth > 0 && memory.numberOfElements === 0) return;
		const y = row * height;
		if (isInputMemoryDeclaration(memory)) {
			widgets.inputs.push({ x: 0, y });
		}
		if (isProjectGroup || isOutputMemoryDeclaration(memory)) {
			widgets.outputs.push({
				x: codeBlock.width - width,
				y,
				calibratedMax: 0,
				calibratedMin: 0,
				memory,
			});
		}
	};

	if (isProjectGroup) {
		for (const { targetMemory, lineNumber } of getProjectGroupMemoryExposures(codeBlock, state)) {
			addConnector(targetMemory, displayRowToGridRow(lineNumber, codeBlock.gaps));
		}
		return widgets;
	}
	const isFunction = codeBlock.blockType === 'function';
	const compiled = isFunction
		? getCompiledFunctionForCodeBlock(codeBlock, state)
		: getCompiledModuleForCodeBlock(codeBlock, state);
	if (!compiled) return widgets;

	if (!isFunction) {
		const plannedModule = state.compiler.result.memoryPlan.modules[compiled.id];
		if (!plannedModule) return widgets;
		for (const memory of plannedModule.declarations) {
			addConnector(memory, displayRowToGridRow(memory.lineNumber, codeBlock.gaps));
		}
	}
	for (const slot of Object.values(compiled.referenceSlots)) {
		widgets.inputs.push({ x: 0, y: displayRowToGridRow(slot.lineNumber, codeBlock.gaps) * height });
	}
	widgets.inputs.sort((left, right) => left.y - right.y);
	return widgets;
}
