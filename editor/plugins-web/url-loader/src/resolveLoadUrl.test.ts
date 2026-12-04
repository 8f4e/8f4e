import { expect, it } from 'vitest';
import resolveLoadUrl from './resolveLoadUrl';

const page = 'https://editor.example/editor/index.html';

it.each([
	['kick.pcm', undefined, 'https://editor.example/editor/kick.pcm'],
	['kick.pcm', 'https://assets.example/samples', 'https://assets.example/samples/kick.pcm'],
	['kick.pcm', 'https://assets.example/samples/', 'https://assets.example/samples/kick.pcm'],
	['../kick.pcm', 'https://assets.example/samples/drums/', 'https://assets.example/samples/kick.pcm'],
	['kick.pcm', './samples', 'https://editor.example/editor/samples/kick.pcm'],
	['kick.pcm', '/samples', 'https://editor.example/samples/kick.pcm'],
	['/kick.pcm', 'https://assets.example/samples/', 'https://assets.example/kick.pcm'],
	['https://other.example/kick.pcm', 'https://assets.example/samples/', 'https://other.example/kick.pcm'],
	['//other.example/kick.pcm', 'http://assets.example/samples/', 'http://other.example/kick.pcm'],
	['https://other.example/kick.pcm', 'http://[', 'https://other.example/kick.pcm'],
	['kick.pcm', 'http://[', undefined],
])('resolves %s against %s', (url, base, expected) => {
	expect(resolveLoadUrl(url, base, page)).toBe(expected);
});
