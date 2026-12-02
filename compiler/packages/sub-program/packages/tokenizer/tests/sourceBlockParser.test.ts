import type { CompilerASTLine, DiagnosticSource } from '@8f4e/language-spec';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
	compileToAST,
	parseSourceBlock,
	type SourceBlockParseResult,
	type SourceBlockParser,
	SyntaxErrorCode,
	type SyntaxErrorLine,
	type SyntaxResult,
} from '../src';

function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
		for (const child of Object.values(value)) deepFreeze(child);
		Object.freeze(value);
	}
	return value;
}

describe('parseSourceBlock', () => {
	it('parses readonly source into fresh, owner-neutral syntax', () => {
		const code = Object.freeze(['module example', 'push 1', 'moduleEnd']);
		const first = parseSourceBlock(code);
		const second = parseSourceBlock(code);

		expect(first.ok).toBe(true);
		if (!first.ok || !second.ok) throw new Error('Expected valid source');
		expect(first.value).toEqual(second.value);
		expect(first.value).not.toBe(second.value);
		for (const line of first.value.lines) expect(line.diagnosticSource).toEqual({ kind: 'document' });
	});
	it('reads changed source without affecting earlier syntax', () => {
		const code = ['function example', 'push 1', 'functionEnd int'];
		const first = parseSourceBlock(code);
		code[1] = 'push 2';
		const second = parseSourceBlock(code);

		if (!first.ok || !second.ok) throw new Error('Expected valid source');
		expect(first.value.lines[1].arguments[0]).toMatchObject({ value: 1 });
		expect(second.value.lines[1].arguments[0]).toMatchObject({ value: 2 });
	});

	it('returns source-relative failure data for invalid syntax', () => {
		expect(parseSourceBlock(['constants settings', 'push 1', 'constantsEnd'])).toMatchObject({
			ok: false,
			issue: {
				code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK,
				line: { lineNumber: 1, instruction: 'push' },
			},
		});
	});

	it.each([
		{
			name: 'empty source',
			code: [],
			errorCode: SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			lineNumber: 0,
		},
		{
			name: 'malformed instruction',
			code: ['module example', 'push', 'moduleEnd'],
			errorCode: SyntaxErrorCode.MISSING_ARGUMENT,
			lineNumber: 1,
		},
		{
			name: 'malformed token',
			code: ['module example', 'push "unterminated', 'moduleEnd'],
			errorCode: SyntaxErrorCode.INVALID_STRING_LITERAL,
			lineNumber: 1,
		},
		{
			name: 'malformed continuation',
			code: ['module example', 'push', '-', 'moduleEnd'],
			errorCode: SyntaxErrorCode.MISSING_ARGUMENT,
			lineNumber: 2,
		},
		{
			name: 'malformed continuation token',
			code: ['module example', 'push', '- "unterminated', 'moduleEnd'],
			errorCode: SyntaxErrorCode.INVALID_STRING_LITERAL,
			lineNumber: 2,
		},
		{
			name: 'unclosed block',
			code: ['module example', 'push 1'],
			errorCode: SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			lineNumber: 0,
		},
	])('locates failures for $name', ({ code, errorCode, lineNumber }) => {
		const result = parseSourceBlock(code);
		if (result.ok) throw new Error('Expected invalid source');
		expect(result.issue.code).toBe(errorCode);
		expect(result.issue.line.lineNumber).toBe(lineNumber);
	});

	it('requires a located failure for complete source parsers but not individual syntax helpers', () => {
		type BlockFailure = Extract<SourceBlockParseResult, { ok: false }>;
		type HelperFailure = Extract<SyntaxResult<string>, { ok: false }>;
		expectTypeOf<ReturnType<typeof parseSourceBlock>>().toEqualTypeOf<SourceBlockParseResult>();
		expectTypeOf<ReturnType<SourceBlockParser>>().toEqualTypeOf<SourceBlockParseResult>();
		expectTypeOf<BlockFailure['issue']['line']>().toEqualTypeOf<SyntaxErrorLine>();
		expectTypeOf<HelperFailure['issue']['line']>().toEqualTypeOf<SyntaxErrorLine | undefined>();
	});
});

describe('compileToAST with a source block parser', () => {
	const firstOwner = { kind: 'block', projectBlockId: 4, projectGroupPath: 'left' } as const;
	const secondOwner = { kind: 'block', projectBlockId: 9, projectGroupPath: 'right' } as const;
	const includeOwner = {
		kind: 'include',
		includeId: 'math',
		symbolName: 'double',
		projectGroupPath: 'right',
		includeSite: { projectBlockId: 12, lineNumber: 3 },
	} as const;

	it('binds reused immutable syntax to the current source without changing the original or earlier results', () => {
		const code = Object.freeze(['function double', 'param int value', 'push value', 'functionEnd int']);
		const syntax = deepFreeze(parseSourceBlock(code));
		if (!syntax.ok) throw new Error('Expected valid source');
		const parser = vi.fn<SourceBlockParser>(() => syntax);
		const first = compileToAST(code, firstOwner, parser);
		const second = compileToAST(code, secondOwner, parser);
		const include = compileToAST(code, includeOwner, parser);

		expect(parser).toHaveBeenCalledTimes(3);
		expect(parser).toHaveBeenCalledWith(code);
		for (const [result, source] of [
			[first, firstOwner],
			[second, secondOwner],
			[include, includeOwner],
		] as const) {
			for (const line of result.lines) expect(line.diagnosticSource).toEqual(source);
		}
		for (const line of syntax.value.lines) expect(line.diagnosticSource).toEqual({ kind: 'document' });
		if (first.type !== 'function' || second.type !== 'function' || syntax.value.type !== 'function')
			throw new Error('Expected function syntax');
		expect(first.signature).toEqual(syntax.value.signature);
		expect(first.signature).not.toBe(syntax.value.signature);
		expect(first.signature.parameters).not.toBe(second.signature.parameters);
		expect(first.signature.returns).not.toBe(second.signature.returns);
	});

	it.each([
		{ name: 'module', code: ['module state', 'int value', 'moduleEnd'] },
		{ name: 'constants', code: ['constants settings', 'const SIZE 2', 'constantsEnd'] },
		{ name: 'exported function', code: ['function helper', '#export', 'functionEnd'] },
		{ name: 'imported function', code: ['function tick', '#import "tick"', 'functionEnd int'] },
	])('binds $name declaration references to the copied instruction stream', ({ code }) => {
		const syntax = deepFreeze(parseSourceBlock(code));
		const ast = compileToAST(code, firstOwner, () => syntax);
		const expectLinked = (line: CompilerASTLine) => {
			expect(ast.lines).toContain(line);
			expect(line.diagnosticSource).toEqual(firstOwner);
		};
		for (const line of ast.lines) expect(line.diagnosticSource).toEqual(firstOwner);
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
		const code = ['constants settings', 'push 1', 'constantsEnd'];
		const failure = deepFreeze(parseSourceBlock(code));
		const owners: DiagnosticSource[] = [firstOwner, secondOwner, includeOwner];
		for (const owner of owners) {
			expect(() => compileToAST(code, owner, () => failure)).toThrow(
				expect.objectContaining({
					diagnostic: expect.objectContaining({
						code: SyntaxErrorCode.INSTRUCTION_NOT_ALLOWED_IN_BLOCK,
						instruction: 'push',
						location: { ...owner, lineNumber: 1 },
					}),
				})
			);
		}
	});
});
