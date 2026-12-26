import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import { isProjectGroupCodeBlock } from '../project/blocks/isProjectGroupCodeBlock';
import { getCompiledFunctionForCodeBlock } from './getCompiledFunctionForCodeBlock';
import { getCompiledModuleForCodeBlock } from './getCompiledModuleForCodeBlock';

export interface CallablePort {
	readonly callableId: string;
	readonly lineNumber: number;
}

/** Projects accepted callable identities onto visible declaration rows, without memory addresses. */
export function getCallablePorts(
	block: EditorCodeBlock,
	state: State
): { inputs: CallablePort[]; outputs: CallablePort[] } {
	if (isProjectGroupCodeBlock(block)) {
		const byGroupPath = state.compiler.result.projectEntryExposuresByGroupPath;
		const accepted = Object.hasOwn(byGroupPath, block.childLevel.path) ? byGroupPath[block.childLevel.path] : [];
		const outputs = block.projectEntryExposures.flatMap(current => {
			const exposure = accepted.find(item => item.name === current.name);
			return exposure
				? [{ callableId: `entry:${block.childLevel!.path}:${exposure.name}`, lineNumber: current.lineNumber }]
				: [];
		});
		return { inputs: [], outputs };
	}
	if (block.blockType === 'function') {
		const fn = getCompiledFunctionForCodeBlock(block, state);
		return { inputs: [], outputs: fn ? [{ callableId: fn.id, lineNumber: fn.ast.functionLine.lineNumber }] : [] };
	}
	const module = getCompiledModuleForCodeBlock(block, state);
	return {
		inputs: (module?.callableBindings ?? []).map(binding => ({
			callableId: binding.connectionId,
			lineNumber: binding.lineNumber,
		})),
		outputs: [],
	};
}
