import type { TypedValueKind } from '@8f4e/editor-state-types';
import {
	BASE_TYPE_METADATA,
	getMemoryBaseType,
	type PlannedMemoryDeclaration,
	type PointeeBaseType,
} from '@8f4e/language-spec';

/** Numeric storage and default display bounds, independent of a renderer or runtime memory instance. */
export interface TypedValueSpec {
	valueType: TypedValueKind;
	elementByteSize: number;
	isInteger: boolean;
	minValue: number;
	maxValue: number;
}

const viewKinds: Record<PointeeBaseType, TypedValueKind> = {
	int8: 'int8',
	int8u: 'uint8',
	int16: 'int16',
	int16u: 'uint16',
	int: 'int32',
	float: 'float32',
	float64: 'float64',
};

function getTypeSpec(type: PointeeBaseType): TypedValueSpec {
	const metadata = BASE_TYPE_METADATA[type];
	return {
		valueType: viewKinds[type],
		elementByteSize: metadata.wordSize,
		isInteger: metadata.isInteger,
		minValue: metadata.isInteger ? metadata.min : -1,
		maxValue: metadata.isInteger ? metadata.max : 1,
	};
}

/** Uses the allocation plan's authoritative storage width, signedness, and numeric kind. */
export function getMemoryValueSpec(
	memory: Pick<PlannedMemoryDeclaration, 'elementWordSize' | 'isInteger' | 'isUnsigned'>
): TypedValueSpec {
	return getTypeSpec(getMemoryBaseType(memory));
}

/** Describes the value after the requested pointer loads; remaining indirection uses 32-bit pointer storage. */
export function getPointeeValueSpec(
	memory: Pick<PlannedMemoryDeclaration, 'pointeeBaseType' | 'pointerDepth'>,
	dereferenceDepth = 1
): TypedValueSpec | undefined {
	return memory.pointeeBaseType
		? getTypeSpec(memory.pointerDepth > dereferenceDepth ? 'int' : memory.pointeeBaseType)
		: undefined;
}

/** Returns the value that a typed array of this storage kind would store. */
export function coerceToMemoryValue(value: number, valueType: TypedValueKind): number {
	switch (valueType) {
		case 'int8':
			return (value << 24) >> 24;
		case 'uint8':
			return value & 0xff;
		case 'int16':
			return (value << 16) >> 16;
		case 'uint16':
			return value & 0xffff;
		case 'int32':
			return value | 0;
		case 'float32':
			return Math.fround(value);
		case 'float64':
			return value;
	}
}
