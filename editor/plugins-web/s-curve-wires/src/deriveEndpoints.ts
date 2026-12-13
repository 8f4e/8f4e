import {
	displayRowToGridRow,
	getCallablePorts,
	getCompiledFunctionForCodeBlock,
	getCompiledModuleForCodeBlock,
} from '@8f4e/editor-state';
import { getProjectGroupMemoryExposures } from '@8f4e/editor-state/memory';
import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import type { PlannedMemoryDeclaration } from '@8f4e/language-spec';

export interface WireInput {
	x: number;
	y: number;
	source:
		| { kind: 'pointer'; allocationUnitAddress: number }
		| { kind: 'reference'; declarationKey: string }
		| { kind: 'callable'; callableId: string };
}

export interface MemoryWireOutput {
	codeBlock: EditorCodeBlock;
	x: number;
	y: number;
	byteAddress: number;
	declarationKey: string;
}

export type WireOutput = MemoryWireOutput | { codeBlock: EditorCodeBlock; x: number; y: number; callableId: string };

export interface WireEndpoints {
	inputs: WireInput[];
	outputs: WireOutput[];
}

function memoryDeclarationKey(moduleId: string, memoryId: number): string {
	return `${moduleId}:${memoryId}`;
}

/** Prepare block-local endpoints from the compiler's memory metadata and settled layout. */
export function deriveEndpoints(codeBlock: EditorCodeBlock, state: State): WireEndpoints {
	const endpoints: WireEndpoints = { inputs: [], outputs: [] };
	if (!codeBlock.name) return endpoints;

	const width = state.viewport.vGrid * 3;
	const height = state.viewport.hGrid;
	const inputX = Math.round(width / 2);
	const outputX = Math.round(codeBlock.width - width + width / 2);
	const lineY = (lineNumber: number) =>
		Math.round(displayRowToGridRow(lineNumber, codeBlock.gaps) * height + height / 2);
	const callable = getCallablePorts(codeBlock, state);
	for (const port of callable.inputs)
		endpoints.inputs.push({
			x: inputX,
			y: lineY(port.lineNumber),
			source: { kind: 'callable', callableId: port.callableId },
		});
	for (const port of callable.outputs)
		endpoints.outputs.push({ codeBlock, x: outputX, y: lineY(port.lineNumber), callableId: port.callableId });
	const isProjectGroup = codeBlock.childLevel !== undefined;
	const addMemory = (moduleId: string, memory: PlannedMemoryDeclaration, lineNumber: number) => {
		const isPointer = memory.pointerDepth > 0;
		if (isPointer && memory.numberOfElements === 0) return;
		const y = lineY(lineNumber);
		if (isPointer) {
			endpoints.inputs.push({
				x: inputX,
				y,
				source: { kind: 'pointer', allocationUnitAddress: memory.allocationUnitAddress },
			});
		}
		if (isProjectGroup || isPointer || !memory.name?.startsWith('_')) {
			endpoints.outputs.push({
				codeBlock,
				x: outputX,
				y,
				byteAddress: memory.byteAddress,
				declarationKey: memoryDeclarationKey(moduleId, memory.id),
			});
		}
	};

	if (isProjectGroup) {
		for (const { targetModuleId, targetMemory, lineNumber } of getProjectGroupMemoryExposures(codeBlock, state)) {
			addMemory(targetModuleId, targetMemory, lineNumber);
		}
		return endpoints;
	}

	const compiledModule = getCompiledModuleForCodeBlock(codeBlock, state);
	if (compiledModule) {
		const plannedModule = state.compiler.result.memoryPlan.modules[compiledModule.id];
		for (const memory of plannedModule?.declarations ?? []) {
			addMemory(compiledModule.id, memory, memory.lineNumber);
		}
	}
	const referenceSlots =
		codeBlock.blockType === 'function'
			? getCompiledFunctionForCodeBlock(codeBlock, state)?.referenceSlots
			: compiledModule?.referenceSlots;
	if (!referenceSlots) return endpoints;
	for (const slot of Object.values(referenceSlots)) {
		endpoints.inputs.push({
			x: inputX,
			y: lineY(slot.lineNumber),
			source: { kind: 'reference', declarationKey: memoryDeclarationKey(slot.targetModuleId, slot.targetMemory.id) },
		});
	}
	endpoints.inputs.sort((left, right) => left.y - right.y);
	return endpoints;
}
