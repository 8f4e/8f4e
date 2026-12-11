import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import resolveLoadUrl, { resolvePickedLoadReference } from './resolveLoadUrl';

beforeEach(() => vi.stubGlobal('document', { baseURI: 'https://editor.example/editor/index.html' }));
afterEach(() => vi.unstubAllGlobals());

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
	expect(resolveLoadUrl(url, base)).toBe(expected);
});

it.each([
	['drums/kick.pcm?version=1', 'kick.pcm', 'drums/snare.pcm'],
	['/samples/drums/kick.pcm', 'kick.pcm', '/samples/drums/snare.pcm'],
	['drums/', undefined, 'drums/snare.pcm'],
])('preserves the relative URL form when replacing %s', (url, selectedPath, expected) => {
	const directoryUrl = 'https://assets.example/samples/drums/';
	const baseUrl = 'https://assets.example/samples/';
	expect(resolvePickedLoadReference(url, { directoryUrl, selectedPath }, 'snare.pcm', baseUrl)).toBe(expected);
});
