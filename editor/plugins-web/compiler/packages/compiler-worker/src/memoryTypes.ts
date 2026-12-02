import type { MemoryDefaultValue } from '@8f4e/language-spec';

/** Why the worker could not reuse its current shared memory. */
export type MemoryReinitReason =
	| { kind: 'no-instance' }
	| { kind: 'memory-size-changed'; prevBytes: number; nextBytes: number }
	| { kind: 'memory-structure-changed' };

/** Describes the worker's memory lifecycle for a compilation result. */
export type MemoryAction = { action: 'reused' } | { action: 'recreated'; reason: MemoryReinitReason };

/** Shared memory selected for initializing or patching the compiled program. */
export type GetOrCreateMemoryResult = {
	memoryRef: WebAssembly.Memory;
	memoryAction: MemoryAction;
	/** Worker-local generation of the shared memory instance, incremented on creation. */
	memoryGeneration: number;
};

/** A changed declaration default to patch in reused memory. */
export type MemoryValueChange = {
	allocationUnitCount: number;
	allocationUnitAddress: number;
	value: MemoryDefaultValue;
	isInteger: boolean;
	isFloat64?: boolean;
	elementWordSize: number;
};
