import { describe, expect, it } from 'vitest';
import { parseSourceBlock } from '../src';

describe('mapEnd syntax', () => {
	it('rejects an omitted output type during syntax validation', () => {
		expect(parseSourceBlock(['module test', 'mapBegin int', 'push 1', 'mapEnd', 'moduleEnd'])).toMatchObject({
			ok: false,
		});
	});
});
