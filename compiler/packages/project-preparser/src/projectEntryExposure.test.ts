import { expect, it } from 'vitest';
import { parseProjectEntryExposureLine } from './projectEntryExposure';

it.each([
	['advance', { kind: 'local-entry', name: 'advance' }],
	['child:tick', { kind: 'exposed-entry', groupName: 'child', publicName: 'tick' }],
])('retains the parsed entry exposure target %s', (source, target) => {
	expect(parseProjectEntryExposureLine(`expose tick entry ${source}`, 3)).toEqual({ name: 'tick', target });
});

it.each([':tick', 'child:', 'child:tick:extra'])('rejects malformed entry exposure target %s', source => {
	expect(() => parseProjectEntryExposureLine(`expose tick entry ${source}`, 3)).toThrow('Expected');
});
