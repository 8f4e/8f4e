import type { MemoryLayoutPlan, WasmMemoryImportLimits } from '@8f4e/language-spec';
import didMemoryLayoutChange from './didMemoryLayoutChange';

type GetOrCreateMemoryResult = {
	memoryRef: WebAssembly.Memory;
	memoryGeneration: number;
	recreated: boolean;
	commit: () => void;
};

let memoryCache: (WasmMemoryImportLimits & { memoryRef: WebAssembly.Memory; memoryGeneration: number }) | undefined;

export default function getOrCreateMemory(
	{ minPages, maxPages }: WasmMemoryImportLimits,
	current: MemoryLayoutPlan,
	previous?: MemoryLayoutPlan
): GetOrCreateMemoryResult {
	const cached = memoryCache;
	if (
		cached &&
		cached.minPages === minPages &&
		cached.maxPages === maxPages &&
		!didMemoryLayoutChange(current, previous)
	) {
		return {
			memoryRef: cached.memoryRef,
			memoryGeneration: cached.memoryGeneration,
			recreated: false,
			commit: () => {},
		};
	}

	const memoryRef = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
	const memoryGeneration = (cached?.memoryGeneration ?? 0) + 1;

	return {
		memoryRef,
		memoryGeneration,
		recreated: true,
		commit: () => {
			memoryCache = { minPages, maxPages, memoryRef, memoryGeneration };
		},
	};
}
