import { compileProject } from '@8f4e/compiler';
import { type MemoryLayoutPlan, WASM_MEMORY_PAGE_SIZE } from '@8f4e/language-spec';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type getOrCreateMemoryType from '../getOrCreateMemory';

const onePage = { minPages: 1, maxPages: 1 };
const twoPages = { minPages: 2, maxPages: 2 };

describe('getOrCreateMemory', () => {
	let getOrCreateMemory: typeof getOrCreateMemoryType;

	beforeEach(async () => {
		vi.resetModules();
		({ default: getOrCreateMemory } = await import('../getOrCreateMemory'));
	});

	async function createMemoryPlan(moduleIds = ['module1']): Promise<MemoryLayoutPlan> {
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
				signatures: [],
				functions: [],
				constants: [],
				includes: [],
				notes: [],
				unknown: [],
			},
			{ startingMemoryAllocationUnitAddress: 0 }
		);

		return result.memoryPlan;
	}

	describe('memory lifecycle', () => {
		it('creates memory with the first generation', async () => {
			const current = await createMemoryPlan();
			const result = getOrCreateMemory(onePage, current);

			expect(result.recreated).toBe(true);
			expect(result.memoryGeneration).toBe(1);
			expect(result.memoryRef).toBeInstanceOf(WebAssembly.Memory);
		});

		it.each([{ moduleIds: ['module1', 'module2'] }, { moduleIds: ['module2'] }])(
			'recreates memory when the module set changes to $moduleIds',
			async ({ moduleIds }) => {
				const previous = await createMemoryPlan();
				const first = getOrCreateMemory(onePage, previous);
				first.commit();
				const current = await createMemoryPlan(moduleIds);
				const result = getOrCreateMemory(onePage, current, previous);

				expect(result.memoryRef).not.toBe(first.memoryRef);
				expect(result.recreated).toBe(true);
				expect(result.memoryGeneration).toBe(first.memoryGeneration + 1);
			}
		);

		it('reuses memory when the module layout is unchanged despite source reordering', async () => {
			const previous = await createMemoryPlan(['module1', 'module2']);
			const first = getOrCreateMemory(onePage, previous);
			first.commit();

			const current = await createMemoryPlan(['module2', 'module1']);
			const result = getOrCreateMemory({ ...onePage }, current, previous);

			expect(result.memoryRef).toBe(first.memoryRef);
			expect(result.recreated).toBe(false);
			expect(result.memoryGeneration).toBe(first.memoryGeneration);
		});

		it('keeps the generation on reuse and advances it on each memory creation', async () => {
			const firstProgram = await createMemoryPlan();
			const secondProgram = await createMemoryPlan(['module1', 'module2']);
			const first = getOrCreateMemory(onePage, firstProgram);
			first.commit();
			const reused = getOrCreateMemory(onePage, firstProgram, firstProgram);
			const changedStructure = getOrCreateMemory(onePage, secondProgram, firstProgram);
			changedStructure.commit();
			const changedLimits = getOrCreateMemory(twoPages, secondProgram, secondProgram);
			changedLimits.commit();
			const latest = getOrCreateMemory(twoPages, secondProgram, secondProgram);

			expect(reused.memoryGeneration).toBe(first.memoryGeneration);
			expect(changedStructure.memoryGeneration).toBe(first.memoryGeneration + 1);
			expect(changedLimits.memoryGeneration).toBe(changedStructure.memoryGeneration + 1);
			expect(latest.memoryGeneration).toBe(changedLimits.memoryGeneration);
		});

		it('keeps the committed memory when a replacement allocation is not committed', async () => {
			const firstProgram = await createMemoryPlan();
			const secondProgram = await createMemoryPlan(['module1', 'module2']);
			const first = getOrCreateMemory(onePage, firstProgram);
			first.commit();

			const tentative = getOrCreateMemory(onePage, secondProgram, firstProgram);
			expect(tentative.recreated).toBe(true);
			expect(tentative.memoryRef).not.toBe(first.memoryRef);

			const reused = getOrCreateMemory(onePage, firstProgram, firstProgram);
			expect(reused.recreated).toBe(false);
			expect(reused.memoryRef).toBe(first.memoryRef);
			expect(reused.memoryGeneration).toBe(first.memoryGeneration);
		});
	});

	describe('memory creation behavior', () => {
		it('honors both supplied page limits for shared memory', async () => {
			const current = await createMemoryPlan();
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
			const program = await createMemoryPlan();
			const first = getOrCreateMemory({ minPages: 1, maxPages: 2 }, program);
			first.commit();
			const next = getOrCreateMemory(limits, program, program);

			expect(next.memoryRef).not.toBe(first.memoryRef);
			expect(next.recreated).toBe(true);
			expect(next.memoryGeneration).toBe(first.memoryGeneration + 1);
			expect(next.memoryRef.buffer.byteLength).toBe(limits.minPages * WASM_MEMORY_PAGE_SIZE);
		});
	});
});
