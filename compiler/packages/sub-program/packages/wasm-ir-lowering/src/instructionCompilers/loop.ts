import { WASM_BLOCK, WASM_END, WASM_I32_ADD, WASM_I32_GE_S, WASM_IF, WASM_LOOP } from '@8f4e/compiler-wasm-utils';
import type { CodegenLoopBlockStackFrame, InstructionCompiler, ResolvedLoopLine } from '@8f4e/language-spec';
import { BlockType, wasmLocalGet as localGet, wasmLocalSet as localSet } from '@8f4e/language-spec';
import { pushBlock } from '@8f4e/semantic-utils';
import { allocateLocal } from '../localStorage';
import { br, i32const } from '../operations';
import { saveByteCode } from './utils/saveByteCode';

/**
 * Instruction compiler for `loop`.
 * @see [Instruction docs](../../../../../../docs/instructions/control-flow.md)
 */
const loop: InstructionCompiler<ResolvedLoopLine> = (line, context) => {
	const loopCounterIndex = allocateLocal(context, { isInteger: true });
	let readBound;
	if (line.runtimeBound) {
		const boundIndex = allocateLocal(context, { isInteger: true });
		saveByteCode(context, localSet(boundIndex));
		readBound = localGet(boundIndex);
	} else {
		readBound = i32const(line.arguments[0].value);
	}

	const loopBlock: CodegenLoopBlockStackFrame = {
		expectedResultTypes: [],
		blockType: BlockType.LOOP,
		loopCounterIndex,
	};

	pushBlock(context, loopBlock);

	return saveByteCode(context, [
		...i32const(0),
		...localSet(loopCounterIndex),
		{ kind: 'block', opcode: WASM_BLOCK, results: [] },
		{ kind: 'block', opcode: WASM_LOOP, results: [] },
		...localGet(loopCounterIndex),
		...readBound,
		WASM_I32_GE_S,
		{ kind: 'block', opcode: WASM_IF, results: [] },
		...br(2),
		WASM_END,
		...localGet(loopCounterIndex),
		...i32const(1),
		WASM_I32_ADD,
		...localSet(loopCounterIndex),
	]);
};

export default loop;
