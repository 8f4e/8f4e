import { describe, expect, it } from 'vitest';
import { createASTCache } from '../astCache';

const firstSource = ['module first', 'int value 1', 'moduleEnd'];
const secondSource = ['module second', 'int value 2', 'moduleEnd'];
const invalidSource = ['module invalid', 'notAnInstruction', 'moduleEnd'];

describe('worker AST cache', () => {
	it('shares identical source within and across compilations', () => {
		const cache = createASTCache();
		const initialStats = cache.getStats();
		expect(initialStats).toEqual({ hits: 0, misses: 0 });
		const compilation = cache.beginCompilation();
		const first = compilation.parseBlock([...firstSource]);
		expect(first.ok).toBe(true);
		expect(compilation.parseBlock([...firstSource])).toBe(first);
		compilation.commit();
		const next = cache.beginCompilation();
		expect(next.parseBlock([...firstSource])).toBe(first);
		expect(cache.getStats()).toEqual({ hits: 2, misses: 1 });
		expect(initialStats).toEqual({ hits: 0, misses: 0 });
	});

	it('reparses when a source array mutates in place, including documentation edits', () => {
		const cache = createASTCache();
		const code = ['function example', '; @doc First.', 'functionEnd'];
		const compilation = cache.beginCompilation();
		const first = compilation.parseBlock(code);
		expect(first).toMatchObject({ ok: true, value: { documentation: { description: 'First.' } } });
		compilation.commit();

		code[1] = '; @doc Second.';
		const next = cache.beginCompilation();
		const updated = next.parseBlock(code);
		expect(updated).not.toBe(first);
		expect(updated).toMatchObject({ ok: true, value: { documentation: { description: 'Second.' } } });
		expect(first).toMatchObject({ ok: true, value: { documentation: { description: 'First.' } } });
		expect(next.parseBlock(code)).toBe(updated);
		expect(cache.getStats()).toEqual({ hits: 1, misses: 2 });
	});

	it('releases syntax no longer used by a successful compilation', () => {
		const cache = createASTCache();
		const first = cache.beginCompilation();
		const used = first.parseBlock(firstSource);
		const unused = first.parseBlock(secondSource);
		first.commit();

		const next = cache.beginCompilation();
		expect(next.parseBlock(firstSource)).toBe(used);
		next.commit();

		const restored = cache.beginCompilation();
		expect(restored.parseBlock(secondSource)).not.toBe(unused);
		expect(cache.getStats()).toEqual({ hits: 1, misses: 3 });
	});

	it('retains the last successful compilation after failure without caching tentative or invalid syntax', () => {
		const cache = createASTCache();
		const first = cache.beginCompilation();
		const retained = first.parseBlock(firstSource);
		first.commit();

		const failed = cache.beginCompilation();
		const tentative = failed.parseBlock(secondSource);
		const invalid = failed.parseBlock(invalidSource);
		expect(tentative.ok).toBe(true);
		expect(invalid.ok).toBe(false);
		expect(failed.parseBlock(invalidSource)).not.toBe(invalid);

		const restored = cache.beginCompilation();
		expect(restored.parseBlock(firstSource)).toBe(retained);
		expect(restored.parseBlock(secondSource)).not.toBe(tentative);
		expect(cache.getStats()).toEqual({ hits: 1, misses: 5 });
	});
});
