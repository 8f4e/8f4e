import { parseProjectSource } from '@8f4e/compiler';
import { expect, it } from 'vitest';
import { applyEnvOverrides } from '../src/compile/envOverrides';

it('replaces only the constants source changed by an override', () => {
	const project = parseProjectSource(`8f4e/v1
constants env
const RATE 48000
constantsEnd
constants unchanged
const VALUE 1
constantsEnd
entry main
module voice
moduleEnd
entryEnd`);
	const updated = applyEnvOverrides(project, new Map([['RATE', '96000']]));

	expect(updated.constants[0].code).toContain('const RATE 96000');
	expect(project.constants[0].code).toContain('const RATE 48000');
	expect(updated.constants[1]).toBe(project.constants[1]);
	expect(updated.entries).toBe(project.entries);
	expect(updated.execution).toBe(project.execution);
	expect(applyEnvOverrides(project, new Map([['RATE', '48000']]))).toBe(project);
	expect(() => applyEnvOverrides(project, new Map([['MISSING', '1']]))).toThrow('Unknown root env constant: MISSING');
});
