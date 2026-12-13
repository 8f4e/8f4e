import type { PlannedMemoryDeclaration, PlannedMemoryModule } from './memory';
import type { Const } from './semantic';

/**
 * Creates a resolved value representing the start byte address of a memory item.
 *
 * @param memoryItem - Memory item whose start address should be represented.
 * @param moduleId - Optional owning module id for intermodule safe-range metadata.
 * @returns Integer value with address safe-range metadata.
 */
export function memoryStartAddressValue(memoryItem: PlannedMemoryDeclaration, moduleId?: string): Const {
	return {
		value: memoryItem.byteAddress,
		isInteger: true,
		address: {
			safeRange: {
				source: 'memory-start',
				byteAddress: memoryItem.byteAddress,
				safeByteLength: memoryItem.allocatedByteLength,
				...(moduleId ? { moduleId } : {}),
				memoryId: memoryItem.id,
			},
		},
	};
}

/**
 * Creates a resolved value representing the exclusive logical end of a memory item.
 *
 * @param memoryItem - Memory item whose exclusive end should be represented.
 * @param moduleId - Optional owning module id for intermodule safe-range metadata.
 * @returns Integer value with address safe-range metadata.
 */
export function memoryEndAddressValue(memoryItem: PlannedMemoryDeclaration, moduleId?: string): Const {
	return {
		value: memoryItem.endByteAddress,
		isInteger: true,
		address: {
			safeRange: {
				source: 'memory-end',
				byteAddress: memoryItem.endByteAddress,
				safeByteLength: 0,
				...(moduleId ? { moduleId } : {}),
				memoryId: memoryItem.id,
			},
		},
	};
}

/**
 * Creates a resolved value representing the start byte address of a module.
 *
 * @param module - Module whose address should be represented.
 * @returns Integer value with module address safe-range metadata.
 */
export function moduleStartAddressValue(module: PlannedMemoryModule): Const {
	return {
		value: module.byteAddress,
		isInteger: true,
		address: {
			safeRange: {
				source: 'module-start',
				byteAddress: module.byteAddress,
				safeByteLength: module.allocatedByteLength,
				moduleId: module.id,
			},
		},
	};
}
