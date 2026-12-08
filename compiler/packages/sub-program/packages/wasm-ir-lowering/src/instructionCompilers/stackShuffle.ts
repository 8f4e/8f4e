import type { CompilerASTLine, InstructionCompiler } from '@8f4e/language-spec';
import { functionValueTypeToLocalMetadata, getInstructionSpec, wasmLocalGet, wasmLocalSet } from '@8f4e/language-spec';
import { allocateLocal } from '../localStorage';
import { saveByteCode } from './utils/saveByteCode';

type StackShuffleLine = CompilerASTLine & { readonly instruction: 'dup' | 'swap' | 'over' };

/** Lower structural stack operations using the input-copy order declared in the language spec. */
const stackShuffle: InstructionCompiler<StackShuffleLine> = (line, context, facts) => {
	const locals = facts.stackAnalysis.consumedOperands.map(operand =>
		allocateLocal(context, functionValueTypeToLocalMetadata(operand.valueType))
	);
	const instructions = locals.slice().reverse().flatMap(wasmLocalSet);
	for (const { inputIndex } of getInstructionSpec(line.instruction).stack.effect.produces) {
		instructions.push(...wasmLocalGet(locals[inputIndex]));
	}
	return saveByteCode(context, instructions);
};

export default stackShuffle;
