import { describe, expect, it } from 'vitest';
import { parseProjectPassLine } from './parseProjectPassLine';
import { SyntaxErrorCode } from './syntax/syntaxError';

describe('parseProjectPassLine', () => {
	it('parses one same-named namespace and ignores inline comments', () => {
		expect(parseProjectPassLine('pass env ; required by child', 7)).toEqual({
			diagnosticSource: { kind: 'document' },
			instruction: 'pass',
			lineNumber: 7,
			parentName: 'env',
			localName: 'env',
		});
	});

	it('parses the local alias as a second identifier', () => {
		expect(parseProjectPassLine('pass env outerEnv ; required by child', 7)).toEqual({
			diagnosticSource: { kind: 'document' },
			instruction: 'pass',
			lineNumber: 7,
			parentName: 'env',
			localName: 'outerEnv',
		});
	});

	it.each(['pass ENV', 'pass ENV outerEnv', 'pass helper PARENT_HELPER'])(
		'rejects names with a naming pattern reserved for constants: %s',
		line => {
			expect(() => parseProjectPassLine(line, 9)).toThrow(
				expect.objectContaining({
					code: SyntaxErrorCode.INVALID_IDENTIFIER,
					message: expect.stringContaining('reserved for constants'),
					line: expect.objectContaining({ lineNumber: 9, instruction: 'pass' }),
				})
			);
		}
	);

	it.each([
		'pass',
		'pass env outerEnv extra',
		'pass invalid/name',
		'pass 1env',
		'pass env invalid/name',
		'pass env 1alias',
	])('rejects invalid pass declaration %s', line => {
		expect(() => parseProjectPassLine(line, 9)).toThrow(
			expect.objectContaining({ line: expect.objectContaining({ lineNumber: 9, instruction: 'pass' }) })
		);
	});

	it('rejects instructions outside the project namespace grammar', () => {
		expect(() => parseProjectPassLine('const SAMPLE_RATE 48000', 2)).toThrow(
			expect.objectContaining({ code: SyntaxErrorCode.UNRECOGNISED_INSTRUCTION })
		);
	});
});
