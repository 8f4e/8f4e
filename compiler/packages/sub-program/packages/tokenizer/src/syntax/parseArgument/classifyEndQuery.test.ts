import { describe, expect, it } from 'vitest';
import { SyntaxErrorCode } from '../syntaxError';
import { classifyEndQuery } from './classifyEndQuery';

describe('exclusive-end query syntax', () => {
	it.each([
		['end(buffer)', { scope: 'local', targetKind: 'memory', targetMemoryId: 'buffer' }],
		['end(*connection)', { scope: 'local', targetKind: 'pointee', targetMemoryId: 'connection' }],
		[
			'end(source:buffer)',
			{ scope: 'intermodule', targetKind: 'memory', targetModuleId: 'source', targetMemoryId: 'buffer' },
		],
		[
			'end(source:2)',
			{ scope: 'intermodule', targetKind: 'indexed-memory', targetModuleId: 'source', targetMemoryIndex: 2 },
		],
		[
			'end(this:0)',
			{ scope: 'intermodule', targetKind: 'indexed-memory', targetModuleId: 'this', targetMemoryIndex: 0 },
		],
	])('parses %s as a first-class query', (value, target) =>
		expect(classifyEndQuery(value)).toEqual({ type: 'identifier', referenceKind: 'end-address', value, ...target })
	);
	it.each([
		'end()',
		'end(*)',
		'end(**buffer)',
		'end(&buffer)',
		'end(source:)',
		'end(this:)',
		'end(source:buffer:other)',
		'end(buffer',
		'end(end(buffer))',
	])('rejects invalid %s', value =>
		expect(() => classifyEndQuery(value)).toThrow(expect.objectContaining({ code: SyntaxErrorCode.INVALID_IDENTIFIER }))
	);
	it('does not classify a start address as a query', () => expect(classifyEndQuery('&buffer')).toBeNull());
});
