import { compileProject } from '@8f4e/compiler';
import { WASM_MEMORY_PAGE_SIZE } from '@8f4e/language-spec';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProgramMemoryStructure } from '../didProgramOrMemoryStructureChange';
import type getOrCreateMemoryType from '../getOrCreateMemory';

const onePage = { minPages: 1, maxPages: 1 };
const twoPages = { minPages: 2, maxPages: 2 };

describe('getOrCreateMemory', () => {
	let getOrCreateMemory: typeof getOrCreateMemoryType;

	beforeEach(async () => {
		vi.resetModules();
		({ default: getOrCreateMemory } = await import('../getOrCreateMemory'));
	});

	async function createProgramMemoryStructure(moduleIds = ['module1']): Promise<ProgramMemoryStructure> {
		const result = await compileProject(
			{
				entries: ['main'],
				execution: [
					...moduleIds.map((id, projectBlockId) => ({
						type: 'module' as const,
						id: projectBlockId,
						entry: 'main',
						code: [`module ${id}`, 'int value 0', 'moduleEnd'],
					})),
				],
				functions: [],
				constants: [],
				includes: [],
				notes: [],
				unknown: [],
			},
			{ startingMemoryAllocationUnitAddress: 0 }
		);

		return {
			compiledModules: result.compiledModules,
			memoryPlan: result.memoryPlan,
		};
	}

	describe('memory action reporting', () => {
		it('should report "no-instance" reason when memory is created for the first time', async () => {
			const current = await createProgramMemoryStructure();
			const result = getOrCreateMemory(onePage, current);

			expect(result.memoryAction).toEqual({
				action: 'recreated',
				reason: { kind: 'no-instance' },
			});
			expect(result.memoryRef).toBeInstanceOf(WebAssembly.Memory);
		});

		it('should report "memory-size-changed" reason when memory size changes', async () => {
			// First call creates initial memory
			const previous = await createProgramMemoryStructure();
			getOrCreateMemory(onePage, previous);

			// Second call with different size
			const current = await createProgramMemoryStructure();
			const result = getOrCreateMemory(twoPages, current, previous);

			expect(result.memoryAction).toEqual({
				action: 'recreated',
				reason: {
					kind: 'memory-size-changed',
					prevBytes: WASM_MEMORY_PAGE_SIZE,
					nextBytes: 2 * WASM_MEMORY_PAGE_SIZE,
				},
			});
		});

		it('should report "memory-structure-changed" reason when structure changes', async () => {
			// First call creates initial memory
			const previous = await createProgramMemoryStructure();
			getOrCreateMemory(onePage, previous);

			// Second call with same size but structure changed (different module count)
			const current = await createProgramMemoryStructure(['module1', 'module2']);
			const result = getOrCreateMemory(onePage, current, previous);

			expect(result.memoryAction).toEqual({
				action: 'recreated',
				reason: { kind: 'memory-structure-changed' },
			});
		});

		it('should report "reused" action when memory is reused', async () => {
			// First call creates initial memory
			const previous = await createProgramMemoryStructure();
			const first = getOrCreateMemory(onePage, previous);

			// Second call with same size and no structure change
			const current = await createProgramMemoryStructure();
			const result = getOrCreateMemory({ ...onePage }, current, previous);

			expect(result.memoryRef).toBe(first.memoryRef);
			expect(result.memoryAction).toEqual({
				action: 'reused',
			});
		});

		it('keeps the generation on reuse and advances it on each memory creation', async () => {
			const firstProgram = await createProgramMemoryStructure();
			const secondProgram = await createProgramMemoryStructure(['module1', 'module2']);
			const first = getOrCreateMemory(onePage, firstProgram);
			const reused = getOrCreateMemory(onePage, firstProgram, firstProgram);
			const changedStructure = getOrCreateMemory(onePage, secondProgram, firstProgram);
			const changedLimits = getOrCreateMemory(twoPages, secondProgram, secondProgram);
			const latest = getOrCreateMemory(twoPages, secondProgram, secondProgram);

			expect(reused.memoryGeneration).toBe(first.memoryGeneration);
			expect(changedStructure.memoryGeneration).toBe(first.memoryGeneration + 1);
			expect(changedLimits.memoryGeneration).toBe(changedStructure.memoryGeneration + 1);
			expect(latest.memoryGeneration).toBe(changedLimits.memoryGeneration);
		});

		it('should prioritize memory-size-changed over memory-structure-changed when both occur', async () => {
			// First call creates initial memory
			const previous = await createProgramMemoryStructure();
			getOrCreateMemory(onePage, previous);

			// Second call with both size and structure changed
			const current = await createProgramMemoryStructure(['module1', 'module2']);
			const result = getOrCreateMemory(twoPages, current, previous);

			expect(result.memoryAction).toEqual({
				action: 'recreated',
				reason: {
					kind: 'memory-size-changed',
					prevBytes: WASM_MEMORY_PAGE_SIZE,
					nextBytes: 2 * WASM_MEMORY_PAGE_SIZE,
				},
			});
		});
	});

	describe('memory creation behavior', () => {
		it('honors both supplied page limits for shared memory', async () => {
			const current = await createProgramMemoryStructure();
			const { memoryRef } = getOrCreateMemory({ minPages: 2, maxPages: 3 }, current);

			expect(memoryRef.buffer).toBeInstanceOf(SharedArrayBuffer);
			expect(memoryRef.buffer.byteLength).toBe(2 * WASM_MEMORY_PAGE_SIZE);
			expect(memoryRef.grow(1)).toBe(2);
			expect(() => memoryRef.grow(1)).toThrow(RangeError);
		});

		it.each([
			{ minPages: 2, maxPages: 2 },
			{ minPages: 1, maxPages: 3 },
		])('recreates memory when its import limits change to $minPages–$maxPages', async limits => {
			const program = await createProgramMemoryStructure();
			const first = getOrCreateMemory({ minPages: 1, maxPages: 2 }, program);
			const next = getOrCreateMemory(limits, program, program);

			expect(next.memoryRef).not.toBe(first.memoryRef);
			expect(next.memoryAction).toEqual({
				action: 'recreated',
				reason: {
					kind: 'memory-size-changed',
					prevBytes: WASM_MEMORY_PAGE_SIZE,
					nextBytes: limits.minPages * WASM_MEMORY_PAGE_SIZE,
				},
			});
		});
	});
});
