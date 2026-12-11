import { getError } from '@8f4e/compiler-diagnostics';
import type { CompilationContext, CompilerASTLine } from '@8f4e/language-spec';
import { BASE_TYPE_METADATA, ErrorCode } from '@8f4e/language-spec';
import { getClampAccessByteWidth, getClampedAddressStackItem, getModuleAddressRange } from '@8f4e/semantic-utils';
import { kindToStackItem } from '../utils/pushValueKind';
import { consume, createStackValue, produce } from './stack';
import type { InstructionAnalysisResult } from './types';

/**
 * Preserves the type of a pointer read from a typed slot.
 * The slot's address and bounds do not describe the pointer stored there.
 */
export function analyzeLoad(context: CompilationContext): InstructionAnalysisResult {
	const consumed = consume(context, 1);
	const [address] = consumed;
	const pointee = address.kind === 'address' ? address.pointsTo : undefined;
	const value =
		pointee && pointee.pointerDepth > 1
			? kindToStackItem('int32', {
					isNonZero: false,
					address: {},
					pointsTo: { baseType: pointee.baseType, pointerDepth: pointee.pointerDepth - 1 },
				})
			: createStackValue('int', { isNonZero: false });

	const produced = [value];
	produce(context, produced);
	return { consumed, produced };
}

/**
 * Produces the floating-point value selected by the address's pointee type.
 *
 * @param context - Compilation context containing the address operand.
 * @returns The consumed address and loaded value facts.
 */
export function analyzeLoadFloat(context: CompilationContext): InstructionAnalysisResult {
	const consumed = consume(context, 1);
	const address = consumed[0];
	const isFloat64 =
		address.kind === 'address' && address.pointsTo?.baseType === 'float64' && address.pointsTo.pointerDepth === 1;
	const produced = [createStackValue(isFloat64 ? 'float64' : 'float', { isNonZero: false })];
	produce(context, produced);
	return { consumed, produced };
}

/** Checks a store against its destination type when stack analysis knows it. */
export function analyzeStore(line: CompilerASTLine, context: CompilationContext): InstructionAnalysisResult {
	const consumed = consume(context, 2);
	const [value, address] = consumed;
	const pointee = address.kind === 'address' ? address.pointsTo : undefined;
	const source = { symbol: context.codeBlockId };
	if (!pointee && 'inlineStoreDestination' in line) {
		throw getError(ErrorCode.INVALID_STORE_DESTINATION, line, source);
	}
	if (address.valueType !== 'int') {
		throw getError(ErrorCode.TYPE_MISMATCH, line, source);
	}
	if (pointee) {
		if (pointee.pointerDepth > 1) {
			const storedPointer = value.kind === 'address' ? value.pointsTo : undefined;
			if (
				value.valueType !== 'int' ||
				(storedPointer &&
					(storedPointer.baseType !== pointee.baseType || storedPointer.pointerDepth !== pointee.pointerDepth - 1))
			) {
				throw getError(ErrorCode.TYPE_MISMATCH, line, source);
			}
		} else {
			const kind = BASE_TYPE_METADATA[pointee.baseType].valueKind;
			const expected = kind === 'int32' ? 'int' : kind === 'float32' ? 'float' : 'float64';
			if (value.valueType !== expected) {
				throw getError(ErrorCode.TYPE_MISMATCH, line, source);
			}
		}
	}
	return { consumed, produced: [] };
}

/**
 * Consumes an address-like value and produces the stack item representing the clamped address range.
 *
 * @param line - AST line being processed.
 * @param context - Compilation context used by the operation.
 * @returns The stack-analysis result for the instruction.
 */
export function analyzeClampAddress(line: CompilerASTLine, context: CompilationContext): InstructionAnalysisResult {
	const consumed = consume(context, 1);
	const accessByteWidth = getClampAccessByteWidth(line);
	const range =
		line.instruction === 'clampAddress'
			? consumed[0].kind === 'address'
				? (consumed[0].address.clampRange ?? consumed[0].address.safeRange)
				: undefined
			: line.instruction === 'clampModuleAddress'
				? getModuleAddressRange(context)
				: undefined;

	if (line.instruction === 'clampAddress' && !range) {
		throw getError(ErrorCode.ADDRESS_RANGE_REQUIRED, line, { symbol: context.codeBlockId });
	}

	if (range && range.safeByteLength < accessByteWidth) {
		throw getError(ErrorCode.ADDRESS_RANGE_TOO_SMALL, line, { symbol: context.codeBlockId });
	}

	const produced = [getClampedAddressStackItem(consumed[0], range, accessByteWidth)];
	produce(context, produced);
	return {
		consumed,
		produced,
		clamp: {
			accessByteWidth,
			...(range ? { range } : {}),
		},
	};
}
