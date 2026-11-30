import { WASM_MEMORY_PAGE_SIZE } from './consts';

/** Rounds a required byte count up to whole WebAssembly pages, with a minimum of one page. */
export function deriveEffectiveMemoryPages(requiredBytes: number): number {
	return Math.max(1, Math.ceil(requiredBytes / WASM_MEMORY_PAGE_SIZE));
}

/**
 * Derives the effective memory size from a required memory footprint.
 * Rounds up to the nearest WebAssembly page boundary (64 KiB) with a minimum of one page.
 *
 * @param requiredBytes - The required memory footprint in bytes
 * @returns The effective memory size in bytes (page-aligned, minimum 1 page)
 */
export function deriveEffectiveMemorySize(requiredBytes: number): number {
	return deriveEffectiveMemoryPages(requiredBytes) * WASM_MEMORY_PAGE_SIZE;
}
