import type { Const, ElementQueryKind, PlannedMemoryDeclaration, PointerMetadata } from '@8f4e/language-spec';
import {
	getDereferencedValueKindFromMetadata,
	getElementCount,
	getElementMaxValue,
	getElementMinValue,
	getElementWordSize,
	getMemoryBaseType,
	getPointeeElementIsIntegerFromMetadata,
	getPointeeElementMaxValueFromMetadata,
	getPointeeElementMinValueFromMetadata,
	getPointeeElementWordSizeFromMetadata,
} from '@8f4e/language-spec';

export type ResolvedMetadataTarget =
	| { kind: 'memory'; memory: PlannedMemoryDeclaration }
	| { kind: 'pointer'; pointers: readonly [PointerMetadata, ...PointerMetadata[]] };

function getBoundValueType(target: ResolvedMetadataTarget): Pick<Const, 'isInteger' | 'isFloat64'> {
	const isInteger =
		target.kind === 'memory' ? target.memory.isInteger : getPointeeElementIsIntegerFromMetadata(target.pointers[0]);
	const isFloat64 =
		target.kind === 'memory'
			? getMemoryBaseType(target.memory) === 'float64'
			: getDereferencedValueKindFromMetadata(target.pointers[0], 1) === 'float64';
	return { isInteger, ...(isFloat64 ? { isFloat64: true } : {}) };
}

/** Evaluates metadata only; target lookup and source-specific pointer facts belong to resolution. */
export function evaluateMetadataQuery(query: ElementQueryKind, target: ResolvedMetadataTarget): Const | undefined {
	switch (query) {
		case 'count': {
			if (target.kind === 'memory') {
				return { value: getElementCount(target.memory), isInteger: true };
			}
			// A memory pointer with an unknown count may still have a known local fallback.
			const count = target.pointers.find(
				pointer => pointer.pointeeBaseType && pointer.pointeeElementCount !== undefined
			)?.pointeeElementCount;
			return count === undefined ? undefined : { value: count, isInteger: true };
		}
		case 'sizeof':
			return {
				value:
					target.kind === 'memory'
						? getElementWordSize(target.memory)
						: getPointeeElementWordSizeFromMetadata(target.pointers[0]),
				isInteger: true,
			};
		case 'max':
			return {
				value:
					target.kind === 'memory'
						? getElementMaxValue(target.memory)
						: getPointeeElementMaxValueFromMetadata(target.pointers[0]),
				...getBoundValueType(target),
			};
		case 'min':
			return {
				value:
					target.kind === 'memory'
						? getElementMinValue(target.memory)
						: getPointeeElementMinValueFromMetadata(target.pointers[0]),
				...getBoundValueType(target),
			};
	}
}
