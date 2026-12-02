import type { WasmMemoryImportLimits } from '@8f4e/language-spec';
import didProgramOrMemoryStructureChange, { type ProgramMemoryStructure } from './didProgramOrMemoryStructureChange';
import type { GetOrCreateMemoryResult, MemoryReinitReason } from './memoryTypes';

let memoryCache: (WasmMemoryImportLimits & { memoryRef: WebAssembly.Memory; memoryGeneration: number }) | undefined;

export default function getOrCreateMemory(
	{ minPages, maxPages }: WasmMemoryImportLimits,
	current: ProgramMemoryStructure,
	previous?: ProgramMemoryStructure
): GetOrCreateMemoryResult {
	const cached = memoryCache;
	const limitsChanged = !cached || cached.minPages !== minPages || cached.maxPages !== maxPages;
	if (cached && !limitsChanged && !didProgramOrMemoryStructureChange(current, previous)) {
		return {
			memoryRef: cached.memoryRef,
			memoryAction: { action: 'reused' },
			memoryGeneration: cached.memoryGeneration,
		};
	}

	const memoryRef = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const memoryGeneration = (cached?.memoryGeneration ?? 0) + 1;
	memoryCache = { minPages, maxPages, memoryRef, memoryGeneration };

	let reason: MemoryReinitReason;
	if (!cached) {
		reason = { kind: 'no-instance' };
	} else if (limitsChanged) {
		reason = {
			kind: 'memory-size-changed',
			prevBytes: cached.memoryRef.buffer.byteLength,
			nextBytes: memoryRef.buffer.byteLength,
		};
	} else {
		reason = { kind: 'memory-structure-changed' };
	}
	return { memoryRef, memoryAction: { action: 'recreated', reason }, memoryGeneration };
}
