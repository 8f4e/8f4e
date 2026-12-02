import { parseSourceBlock, type SourceBlockParser } from '@8f4e/compiler';

/** Cumulative hit and miss counts for syntax lookups in this worker. */
export interface ASTCacheStats {
	hits: number;
	misses: number;
}

type ParsedSyntax = Extract<ReturnType<SourceBlockParser>, { ok: true }>;

/**
 * Retains the validated, source-independent syntax used by the last successful compilation.
 * An unsuccessful attempt leaves that cache intact and does not retain its tentative entries.
 */
export function createASTCache() {
	let entries = new Map<string, ParsedSyntax>();
	const stats: ASTCacheStats = { hits: 0, misses: 0 };

	return {
		beginCompilation() {
			const previous = entries;
			const next = new Map<string, ParsedSyntax>();
			const parseBlock: SourceBlockParser = code => {
				// An exact key includes every line and its boundaries, including documentation comments.
				const key = JSON.stringify(code);
				const cached = next.get(key) ?? previous.get(key);
				if (cached) {
					stats.hits++;
					next.set(key, cached);
					return cached;
				}
				stats.misses++;
				const result = parseSourceBlock(code);
				if (result.ok) next.set(key, result);
				return result;
			};
			return {
				parseBlock,
				commit() {
					entries = next;
				},
			};
		},
		getStats: (): ASTCacheStats => ({ ...stats }),
	};
}
