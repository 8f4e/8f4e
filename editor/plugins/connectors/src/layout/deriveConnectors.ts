import { displayRowToGridRow, getCallablePorts } from '@8f4e/editor-state';
import { getMemoryPortsForCodeBlock } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import type { ConnectorWidgets } from '../types';

/** Place callable and memory connectors on their settled declaration rows. */
export default function deriveConnectors(codeBlock: EditorCodeBlock, state: State): ConnectorWidgets {
	const widgets: ConnectorWidgets = { inputs: [], outputs: [] };
	if (!codeBlock.name) return widgets;

	const outputX = codeBlock.width - state.viewport.vGrid * 3;
	const lineY = (lineNumber: number) => displayRowToGridRow(lineNumber, codeBlock.gaps) * state.viewport.hGrid;
	const callable = getCallablePorts(codeBlock, state);
	for (const { lineNumber } of callable.inputs) {
		widgets.inputs.push({ kind: 'callable', x: 0, y: lineY(lineNumber) });
	}
	for (const { lineNumber } of callable.outputs) {
		widgets.outputs.push({ kind: 'callable', x: outputX, y: lineY(lineNumber) });
	}

	const memoryPorts = getMemoryPortsForCodeBlock(codeBlock, state);
	for (const { lineNumber } of memoryPorts.inputs) {
		widgets.inputs.push({ x: 0, y: lineY(lineNumber) });
	}
	for (const { lineNumber, memory } of memoryPorts.outputs) {
		widgets.outputs.push({ x: outputX, y: lineY(lineNumber), calibratedMax: 0, calibratedMin: 0, memory });
	}
	widgets.inputs.sort((left, right) => left.y - right.y);
	return widgets;
}
