import type { ASTLineBase, InstructionCompiler } from '@8f4e/language-spec';
import {
	BYTE_MEMORY_ACCESS_WIDTH,
	DOUBLE_WORD_MEMORY_ACCESS_WIDTH,
	functionValueTypeToLocalMetadata,
	getInstructionSpec,
	HALF_WORD_MEMORY_ACCESS_WIDTH,
	wasmLocalGet as localGet,
	wasmLocalSet as localSet,
	WORD_MEMORY_ACCESS_WIDTH,
} from '@8f4e/language-spec';
import { allocateLocal } from '../localStorage';
import { f32store, f64store, i32store, i32store8, i32store16 } from '../operations';
import { guardedStoreFromLocals, isSafeMemoryAccess } from './utils/memoryAccessGuard';
import { saveByteCode } from './utils/saveByteCode';

type StoreLine = ASTLineBase<'store', []>;

/**
 * Instruction compiler for `store`.
 * @see [Instruction docs](../../docs/instructions/memory.md)
 */
const store: InstructionCompiler<StoreLine> = (line, context, facts) => {
	const operation = getInstructionSpec(line.instruction).effects.memory;
	const address = facts.stackAnalysis.consumedOperands[operation.addressOperandIndex];
	const value = facts.stackAnalysis.consumedOperands[operation.valueOperandIndex];
	const valueIsInteger = value.valueType === 'int';
	const valueIsFloat64 = value.valueType === 'float64';
	const pointee = address.kind === 'address' ? address.pointsTo : undefined;
	const baseType = pointee?.pointerDepth === 1 ? pointee.baseType : undefined;
	const integerAccessByteWidth =
		baseType === 'int8' || baseType === 'int8u'
			? BYTE_MEMORY_ACCESS_WIDTH
			: baseType === 'int16' || baseType === 'int16u'
				? HALF_WORD_MEMORY_ACCESS_WIDTH
				: WORD_MEMORY_ACCESS_WIDTH;
	const accessByteWidth = valueIsInteger
		? integerAccessByteWidth
		: valueIsFloat64
			? DOUBLE_WORD_MEMORY_ACCESS_WIDTH
			: WORD_MEMORY_ACCESS_WIDTH;
	const instructions = valueIsInteger
		? accessByteWidth === BYTE_MEMORY_ACCESS_WIDTH
			? i32store8()
			: accessByteWidth === HALF_WORD_MEMORY_ACCESS_WIDTH
				? i32store16()
				: i32store()
		: valueIsFloat64
			? f64store()
			: f32store();
	const needsGuard =
		context.enableMemoryGuards && !isSafeMemoryAccess(address, accessByteWidth, context.minimumMemoryBytes);
	const valueType = functionValueTypeToLocalMetadata(value.valueType);
	const lastInstruction = context.instructions.at(-1);
	if (!needsGuard && typeof lastInstruction === 'object' && lastInstruction.kind === 'i32.const') {
		// A constant address can be emitted after saving the value without changing evaluation order.
		context.instructions.pop();
		const valueLocal = allocateLocal(context, valueType);
		return saveByteCode(context, [...localSet(valueLocal), lastInstruction, ...localGet(valueLocal), ...instructions]);
	}
	const addressLocal = allocateLocal(context, { isInteger: true });
	const valueLocal = allocateLocal(context, valueType);
	return saveByteCode(context, [
		// 8f4e takes the address from the top of the stack. Wasm needs the value on top.
		...localSet(addressLocal),
		...localSet(valueLocal),
		...(needsGuard
			? guardedStoreFromLocals(context, addressLocal, valueLocal, accessByteWidth, instructions)
			: [...localGet(addressLocal), ...localGet(valueLocal), ...instructions]),
	]);
};

export default store;
