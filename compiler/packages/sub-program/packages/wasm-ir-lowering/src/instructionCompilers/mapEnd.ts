import type { WASMInstructionCode } from '@8f4e/compiler-wasm-utils';
import { WASM_DROP, WASM_F32_NE, WASM_F64_NE, WASM_I32_NE, WASM_SELECT } from '@8f4e/compiler-wasm-utils';
import type {
	InstructionCompiler,
	MapBlockStackFrame,
	MapEndLine,
	MapRow,
	StackAnalysisNumericValueKind,
	WasmIRInstruction,
} from '@8f4e/language-spec';
import { wasmLocalGet as localGet, wasmLocalSet as localSet } from '@8f4e/language-spec';
import { popBlock } from '@8f4e/semantic-utils';
import { allocateLocal } from '../localStorage';
import { f32const, f64const, i32const } from '../operations';
import { saveByteCode } from './utils/saveByteCode';

const constOp: Record<StackAnalysisNumericValueKind, (v: number) => WasmIRInstruction[]> = {
	int32: i32const,
	float32: f32const,
	float64: f64const,
};

const neOpcode: Record<StackAnalysisNumericValueKind, WASMInstructionCode> = {
	int32: WASM_I32_NE,
	float32: WASM_F32_NE,
	float64: WASM_F64_NE,
};

/**
 * Instruction compiler for `mapEnd`.
 * Closes a map block and emits branchless WebAssembly `select`-based lowering for
 * all collected mapping rows. Consumes the input value from the stack and pushes
 * the mapped result.
 *
 * Lowering algorithm (first-match-wins, branchless):
 * 1. Pop input into `inputLocal`.
 * 2. Push explicit default or typed zero as the initial result on the operand stack.
 * 3. Visit rows in reverse source order:
 *    - result = select(result, value, inputLocal != key)
 *    Earlier source rows overwrite later matches, preserving first-match precedence.
 * 4. Leave the final result on the operand stack.
 *
 * @see [Instruction docs](../../../../../../docs/instructions/control-flow.md)
 */
const mapEnd: InstructionCompiler<MapEndLine> = (_line, context, facts) => {
	const { inputKind, outputKind } = facts.map!;

	const { mapState } = popBlock(context) as MapBlockStackFrame;

	const rows: readonly Readonly<MapRow>[] = mapState.rows;
	const hasDefault = mapState.defaultSet;
	const defaultValue = hasDefault ? mapState.defaultValue! : 0;

	const inputIsFloat64 = inputKind === 'float64';
	const inputIsInteger = inputKind === 'int32';

	if (rows.length === 0) {
		// No rows: discard the input and push the default/zero value
		saveByteCode(context, [WASM_DROP, ...constOp[outputKind](defaultValue)]);
	} else {
		// Allocate only the input local; keep the accumulated result on the operand stack.
		const inputLocalIdx = allocateLocal(context, {
			isInteger: inputIsInteger,
			...(inputIsFloat64 ? { isFloat64: true } : {}),
		});

		// Save the input and push the initial result onto the operand stack.
		saveByteCode(context, [...localSet(inputLocalIdx), ...constOp[outputKind](defaultValue)]);

		// Earlier source rows execute last and win, without mutating the source rows.
		for (let index = rows.length - 1; index >= 0; index--) {
			const row = rows[index];
			saveByteCode(context, [
				// Push the candidate value for this row
				...constOp[outputKind](row.valueValue),
				// Compare the input with this row's key (1 on mismatch, 0 on match).
				...localGet(inputLocalIdx),
				...constOp[inputKind](row.keyValue),
				neOpcode[inputKind],
				// select(accumulatedResult, value, inputLocal != key)
				WASM_SELECT,
			]);
		}
	}

	return context;
};

export default mapEnd;
