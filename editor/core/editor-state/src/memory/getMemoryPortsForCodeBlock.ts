import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import type { PlannedMemoryDeclaration } from '@8f4e/language-spec';
import { getCompiledFunctionForCodeBlock } from '../compiler-metadata/getCompiledFunctionForCodeBlock';
import { getCompiledModuleForCodeBlock } from '../compiler-metadata/getCompiledModuleForCodeBlock';
import { isProjectGroupCodeBlock } from '../project/blocks/isProjectGroupCodeBlock';
import { getProjectGroupMemoryExposures } from './projectGroupMemoryExposures';

interface MemoryPort {
	lineNumber: number;
	memory: PlannedMemoryDeclaration;
}

interface MemoryInputPort extends MemoryPort {
	kind: 'pointer' | 'reference';
}

/** Projects the accepted compiler's canonical declarations onto the block's memory port rows. */
export function getMemoryPortsForCodeBlock(
	block: EditorCodeBlock,
	state: State
): { inputs: MemoryInputPort[]; outputs: MemoryPort[] } {
	const inputs: MemoryInputPort[] = [];
	const outputs: MemoryPort[] = [];
	const ports = { inputs, outputs };
	if (!block.name) return ports;

	const addDeclaration = (memory: PlannedMemoryDeclaration, lineNumber: number, exposed: boolean) => {
		const isPointer = memory.pointerDepth > 0;
		if (isPointer && memory.numberOfElements === 0) return;
		if (isPointer) inputs.push({ kind: 'pointer', lineNumber, memory });
		if (exposed || isPointer || !memory.name?.startsWith('_')) outputs.push({ lineNumber, memory });
	};

	if (isProjectGroupCodeBlock(block)) {
		for (const { lineNumber, targetMemory } of getProjectGroupMemoryExposures(block, state)) {
			addDeclaration(targetMemory, lineNumber, true);
		}
		return ports;
	}

	const isFunction = block.blockType === 'function';
	const compiled = isFunction
		? getCompiledFunctionForCodeBlock(block, state)
		: getCompiledModuleForCodeBlock(block, state);
	if (!compiled) return ports;
	if (!isFunction) {
		const plannedModule = state.compiler.result.memoryPlan.modules[compiled.id];
		for (const memory of plannedModule?.declarations ?? []) {
			addDeclaration(memory, memory.lineNumber, false);
		}
	}
	for (const { lineNumber, targetMemory } of Object.values(compiled.referenceSlots)) {
		inputs.push({ kind: 'reference', lineNumber, memory: targetMemory });
	}
	return ports;
}
