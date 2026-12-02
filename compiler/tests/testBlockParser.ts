import { parseSourceBlock, type SourceBlockParser } from '../src';

function freezeSyntax(value: unknown): void {
	if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
	for (const child of Object.values(value)) freezeSyntax(child);
	Object.freeze(value);
}

/** Supplies reusable syntax without depending on the editor's cache policy. */
export function createTestBlockParser() {
	const syntax = new Map<string, Extract<ReturnType<SourceBlockParser>, { ok: true }>>();
	const stats = { hits: 0, misses: 0 };
	const parseBlock: SourceBlockParser = code => {
		const key = JSON.stringify(code);
		const previous = syntax.get(key);
		if (previous) {
			stats.hits++;
			return previous;
		}
		stats.misses++;
		const result = parseSourceBlock(code);
		if (result.ok) {
			freezeSyntax(result.value);
			syntax.set(key, result);
		}
		return result;
	};
	return { parseBlock, stats, getAST: (code: readonly string[]) => syntax.get(JSON.stringify(code))?.value };
}
