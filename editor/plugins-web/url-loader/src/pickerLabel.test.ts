import { expect, test } from 'vitest';
import { pickerRowLabel } from './pickerLabel';

test('falls back to the file path when the manifest label is empty or whitespace', () => {
	expect(pickerRowLabel({ path: 'kick.pcm', label: '   ' })).toBe('kick.pcm');
	expect(pickerRowLabel({ path: 'kick.pcm', label: '' })).toBe('kick.pcm');
	expect(pickerRowLabel({ path: 'kick.pcm' })).toBe('kick.pcm');
	expect(pickerRowLabel({ path: 'kick.pcm', label: 'Kick' })).toBe('Kick');
});
