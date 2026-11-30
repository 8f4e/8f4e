import { type ProjectObjectModel, WASM_MEMORY_PAGE_SIZE } from '@8f4e/language-spec';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type compileAndUpdateMemoryType from '../compileAndUpdateMemory';

function createInput(modules: Array<{ code: string[] }>): ProjectObjectModel {
	return {
		entries: ['main'],
		execution: [...modules.map((module, id) => ({ ...module, type: 'module' as const, id, entry: 'main' }))],
		constants: [],
		functions: [],
		includes: [],
		notes: [],
		unknown: [],
	};
}

describe('automatic memory sizing', () => {
	let compileAndUpdateMemory: typeof compileAndUpdateMemoryType;

	beforeEach(async () => {
		vi.resetModules();
		({ default: compileAndUpdateMemory } = await import('../compileAndUpdateMemory'));
	});

	it('allocates the minimum imported size when the program requires no bytes', async () => {
		const result = await compileAndUpdateMemory(createInput([]), {
			startingMemoryAllocationUnitAddress: 0,
		});

		expect(result.requiredMemoryBytes).toBe(0);
		expect(result.allocatedMemoryBytes).toBe(WASM_MEMORY_PAGE_SIZE);
		expect(result.memoryRef.buffer.byteLength).toBe(WASM_MEMORY_PAGE_SIZE);
	});

	it('allocates and shrinks shared memory according to the emitted page limits', async () => {
		const compileWithDeclarations = (...declarations: string[]) =>
			compileAndUpdateMemory(createInput([{ code: ['module test', ...declarations, 'moduleEnd'] }]), {
				startingMemoryAllocationUnitAddress: 0,
			});

		const larger = await compileWithDeclarations(`int8u[] padding ${WASM_MEMORY_PAGE_SIZE}`, 'int value 42');
		expect(larger.requiredMemoryBytes).toBe(WASM_MEMORY_PAGE_SIZE + 4);
		expect(larger.allocatedMemoryBytes).toBe(2 * WASM_MEMORY_PAGE_SIZE);
		expect(new DataView(larger.memoryRef.buffer).getInt32(WASM_MEMORY_PAGE_SIZE, true)).toBe(42);

		const smaller = await compileWithDeclarations('int value 7');
		expect(smaller.requiredMemoryBytes).toBe(4);
		expect(smaller.allocatedMemoryBytes).toBe(WASM_MEMORY_PAGE_SIZE);
		expect(smaller.memoryRef).not.toBe(larger.memoryRef);
		expect(smaller.memoryAction).toEqual({
			action: 'recreated',
			reason: {
				kind: 'memory-size-changed',
				prevBytes: 2 * WASM_MEMORY_PAGE_SIZE,
				nextBytes: WASM_MEMORY_PAGE_SIZE,
			},
		});
		expect(new DataView(smaller.memoryRef.buffer).getInt32(0, true)).toBe(7);
	});
});
