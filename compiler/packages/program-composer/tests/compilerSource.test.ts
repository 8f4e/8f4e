import type { CompilerASTLine } from '@8f4e/language-spec';
import { parseSourceBlock, type SourceBlockParser, SyntaxErrorCode } from '@8f4e/tokenizer';
import { describe, expect, it, vi } from 'vitest';
import { compileSourceToAST, createCompilerSource } from '../src/compilerSource';

function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
		for (const child of Object.values(value)) deepFreeze(child);
		Object.freeze(value);
	}
	return value;
}

function createSources(code: string[]) {
	return [
		createCompilerSource({ id: 4, code }, 'left'),
		createCompilerSource({ id: 9, code }, 'right'),
		createCompilerSource(
			{
				code,
				projectBlockId: 12,
				includeLineNumber: 3,
				source: { kind: 'include', includeId: 'math', symbolName: 'double' },
			},
			'right'
		),
	];
}

describe('binding compiler source syntax', () => {
	it('binds reused immutable syntax to the current source without modifying it or earlier results', () => {
		const code = ['function double', 'param int value', 'push value', 'functionEnd int'];
		const syntax = deepFreeze(parseSourceBlock(code));
		if (!syntax.ok || syntax.value.type !== 'function') throw new Error('Expected valid function source');
		const parser = vi.fn<SourceBlockParser>(() => syntax);
		const sources = createSources(code);
		const results = sources.map(source => compileSourceToAST(source, parser));

		expect(parser).toHaveBeenCalledTimes(3);
		expect(parser).toHaveBeenCalledWith(code);
		for (const [index, result] of results.entries()) {
			const source = sources[index];
			for (const line of result.lines) expect(line.diagnosticSource).toEqual(source.diagnosticSource);
			expect(result.projectBlockId).toBe(source.projectBlockId);
			expect(result.source).toEqual(source.source);
			if (result.type !== 'function') throw new Error('Expected function syntax');
			expect(result.signature).toBe(syntax.value.signature);
		}
		for (const line of syntax.value.lines) expect(line.diagnosticSource).toEqual({ kind: 'document' });
		expect(syntax.value.projectBlockId).toBeUndefined();
		expect(syntax.value.source).toBeUndefined();
	});

	it.each([
		{ name: 'module', code: ['module state', 'int value', 'moduleEnd'] },
		{ name: 'constants', code: ['constants settings', 'const SIZE 2', 'constantsEnd'] },
		{ name: 'exported function', code: ['function helper', '#export', 'functionEnd'] },
		{ name: 'imported function', code: ['function tick', '#import "tick"', 'functionEnd int'] },
	])('binds $name declaration references to the copied instruction stream', ({ code }) => {
		const syntax = deepFreeze(parseSourceBlock(code));
		const source = createCompilerSource({ id: 4, code }, 'left');
		const ast = compileSourceToAST(source, () => syntax);
		const expectLinked = (line: CompilerASTLine) => {
			expect(ast.lines).toContain(line);
			expect(line.diagnosticSource).toEqual(source.diagnosticSource);
		};
		for (const line of ast.lines) expect(line.diagnosticSource).toEqual(source.diagnosticSource);
		switch (ast.type) {
			case 'module':
				expectLinked(ast.moduleLine);
				break;
			case 'constants':
				expectLinked(ast.constantsLine);
				break;
			case 'function':
				expectLinked(ast.functionLine);
				expectLinked(ast.functionEndLine);
				if (code.includes('#export')) expect(ast.exportLine).toBeDefined();
				if (code.includes('#import "tick"')) expect(ast.importLine).toBeDefined();
				if (ast.exportLine) expectLinked(ast.exportLine);
				if (ast.importLine) expectLinked(ast.importLine);
				break;
		}
	});

	it('turns the same syntax failure into a diagnostic for each current source owner', () => {
		const code = ['function double', '#export', 'int value', 'functionEnd'];
		const failure = deepFreeze(parseSourceBlock(code));
		for (const source of createSources(code)) {
			expect(() => compileSourceToAST(source, () => failure)).toThrow(
				expect.objectContaining({
					diagnostic: expect.objectContaining({
						code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK,
						instruction: 'int',
						location: { ...source.diagnosticSource, lineNumber: 2 },
					}),
				})
			);
		}
	});
});
