import { describe, expect, it } from 'vitest';
import { parseLine, SyntaxErrorCode } from '../src';

describe('callable target syntax', () => {
	it.each([
		['helper', { kind: 'symbol', name: 'helper' }],
		['compute!$', { kind: 'symbol', name: 'compute!$' }],
		['child:tick', { kind: 'exposed-entry', groupName: 'child', publicName: 'tick' }],
	])('retains the parsed target of %s', (source, target) => {
		expect(parseLine(`fn& tick run ${source}`, 4)).toMatchObject({
			ok: true,
			value: { arguments: [{ value: 'tick' }, { value: 'run' }, { value: source, target }] },
		});
	});

	it.each(['&helper', ':tick', 'child:', 'child:tick:extra', 'child:tick!$', '1'])(
		'rejects malformed target %s on its source row',
		source => {
			expect(parseLine(`fn& tick run ${source}`, 4)).toMatchObject({
				ok: false,
				issue: { code: SyntaxErrorCode.INVALID_ARGUMENT, line: { instruction: 'fn&', lineNumber: 4 } },
			});
		}
	);
});
