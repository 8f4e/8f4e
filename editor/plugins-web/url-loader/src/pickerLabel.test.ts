import { expect, test } from 'vitest';
import { pickerRowLabel } from './pickerLabel';

test('shows only the decoded filename, excluding its directory, query and fragment', () => {
	expect(pickerRowLabel('https://assets.example/samples/drums/kick%20take%5B1%5D.pcm?download=1#preview')).toBe(
		'kick take[1].pcm'
	);
});

test('decodes Unicode filenames and preserves literal plus signs', () => {
	expect(pickerRowLabel('https://other.example/music/%C3%A9tude+1.vgm')).toBe('étude+1.vgm');
});
