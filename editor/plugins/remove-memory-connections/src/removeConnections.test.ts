import { parseBlockDirectives } from '@8f4e/editor-state';
import type { CodeBlockSourcePreparation } from '@8f4e/editor-state-types';
import type { CompilerASTLine } from '@8f4e/language-spec';
import { parseLine, prepareSourceLines } from '@8f4e/tokenizer';
import { describe, expect, it } from 'vitest';
import { hasIntermodularMemoryConnections, removeIntermodularMemoryConnectionsFromCode } from './removeConnections';

function prepareSource(code: readonly string[]): {
	sourcePreparation: CodeBlockSourcePreparation;
	directives: ReturnType<typeof parseBlockDirectives>;
} {
	const prepared = prepareSourceLines(code);
	const parsedMemoryLineByInstructionLine = new Map<number, CompilerASTLine>();
	for (const sourceLine of prepared.lines) {
		const parsed = parseLine(sourceLine.line, sourceLine.lineNumber);
		if (parsed.ok) parsedMemoryLineByInstructionLine.set(sourceLine.lineNumber, parsed.value);
	}
	return {
		sourcePreparation: {
			...prepared,
			directiveLines: [],
			parsedCallableLineBySourceLine: [],
			parsedMemoryLineBySourceLine: prepared.instructionLineBySourceLine.map(instructionLineNumber =>
				instructionLineNumber === undefined ? undefined : parsedMemoryLineByInstructionLine.get(instructionLineNumber)
			),
			parsedCallableLineBySourceLine: code.map(() => undefined),
		},
		directives: parseBlockDirectives(code),
	};
}

function removeConnections(code: readonly string[]) {
	const { sourcePreparation, directives } = prepareSource(code);
	return removeIntermodularMemoryConnectionsFromCode(code, sourcePreparation, directives);
}

function hasConnections(code: readonly string[]) {
	const { sourcePreparation, directives } = prepareSource(code);
	return hasIntermodularMemoryConnections(code, sourcePreparation, directives);
}

describe('remove intermodular memory connections from code', () => {
	it('removes an intermodular scalar memory default', () => {
		const result = removeConnections(['module synth', 'float foo &module:bar', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'float foo', 'moduleEnd']);
	});

	it('keeps local memory references', () => {
		const code = ['module synth', 'float bar &bar', 'moduleEnd'];

		expect(removeConnections(code)).toBeUndefined();
		expect(hasConnections(code)).toBe(false);
	});

	it('preserves inline comments and directives', () => {
		const result = removeConnections([
			'module synth',
			'float foo &module:bar ; @customControl &foo 0 1 0.01',
			'moduleEnd',
		]);

		expect(result).toEqual(['module synth', 'float foo ; @customControl &foo 0 1 0.01', 'moduleEnd']);
	});

	it('preserves quoted semicolons and escaped quotes while removing a default', () => {
		const result = removeConnections([
			'module synth',
			'int label "a; \\"b\\"" &source:value ; keep this comment',
			'moduleEnd',
		]);

		expect(result).toEqual(['module synth', 'int label "a; \\"b\\"" ; keep this comment', 'moduleEnd']);
	});

	it('leaves incomplete source alone while disconnecting other declarations', () => {
		const result = removeConnections(['module synth', 'int unfinished "', 'float foo &source:value', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'int unfinished "', 'float foo', 'moduleEnd']);
	});

	it('removes intermodular array defaults while preserving array size and local defaults', () => {
		const result = removeConnections(['module synth', 'int[] buffer 4 &source:head &tail', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'int[] buffer 4 &tail', 'moduleEnd']);
	});

	it('removes intermodular element queries and end-address references', () => {
		const result = removeConnections([
			'module synth',
			'int countSource count(source:values)',
			'int endSource end(source:values)',
			'moduleEnd',
		]);

		expect(result).toEqual(['module synth', 'int countSource', 'int endSource', 'moduleEnd']);
	});

	it('removes an intermodular rounded single-operand default', () => {
		const result = removeConnections(['module synth', 'int size round(sizeof(source:buffer))', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'int size', 'moduleEnd']);
	});

	it('removes an intermodular scalar default from an argument continuation line', () => {
		const code = ['module synth', 'float foo', '- &source:value ; keep connection note', 'moduleEnd'];

		expect(hasConnections(code)).toBe(true);
		expect(removeConnections(code)).toEqual(['module synth', 'float foo', '; keep connection note', 'moduleEnd']);
	});

	it('drops a continuation line that only carried the intermodular default', () => {
		const code = ['module synth', 'float foo', '- &source:value', 'moduleEnd'];

		expect(removeConnections(code)).toEqual(['module synth', 'float foo', 'moduleEnd']);
	});

	it('removes intermodular continuation arguments while preserving local defaults, comments, and other continuation lines', () => {
		const result = removeConnections([
			'module synth',
			'int[] buffer',
			'- 4 &source:head &tail ; keep inline',
			'- &source:other ; keep note',
			'moduleEnd',
		]);

		expect(result).toEqual(['module synth', 'int[] buffer', '- 4 &tail ; keep inline', '; keep note', 'moduleEnd']);
		expect(result && hasConnections(result)).toBe(false);
	});

	it('handles declarations whose name and size are also on continuation lines', () => {
		const result = removeConnections(['module synth', 'int[]', '- buffer', '- 4 &source:head &tail', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'int[]', '- buffer', '- 4 &tail', 'moduleEnd']);
	});

	it('leaves invalid continuation rows alone while disconnecting valid declarations', () => {
		const result = removeConnections(['module synth', 'float foo', '- "unterminated', '- &source:value', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'float foo', '- "unterminated', 'moduleEnd']);
	});

	it('moves an inline directive on a removed continuation row back to the declaration', () => {
		const result = removeConnections(['module synth', 'float foo', '- &source:value ; @w', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'float foo ; @w', 'moduleEnd']);
	});

	it('keeps a directive on a continuation row that still carries another argument', () => {
		const result = removeConnections(['module synth', 'int[] buffer', '- 4 &source:head ; @w 0x', 'moduleEnd']);

		expect(result).toEqual(['module synth', 'int[] buffer', '- 4 ; @w 0x', 'moduleEnd']);
	});

	it('preserves an existing declaration comment while moving an inline continuation directive', () => {
		const result = removeConnections([
			'module synth',
			'float foo ; keep this note',
			'- &source:value ; @w',
			'moduleEnd',
		]);

		expect(result).toEqual(['module synth', 'float foo ; @w', '; keep this note', 'moduleEnd']);
	});
});
