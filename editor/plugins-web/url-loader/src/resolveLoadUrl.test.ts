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
	['drums/kick.pcm?version=1', 'drums/snare.pcm'],
	['/samples/drums/kick.pcm', 'drums/snare.pcm'],
	['drums/', 'drums/snare.pcm'],
])('writes a path relative to the configured base when replacing %s', (url, expected) => {
	const directoryUrl = 'https://assets.example/samples/drums/';
	const baseUrl = 'https://assets.example/samples/';
	expect(resolvePickedLoadReference(url, { directoryUrl }, `${directoryUrl}snare.pcm`, baseUrl)).toBe(expected);
});

it.each([
	{
		base: 'https://assets.example',
		selected: 'https://assets.example/samples/snare.pcm',
		expected: 'samples/snare.pcm',
	},
	{
		base: 'https://assets.example/samples',
		selected: 'https://assets.example/samples/snare.pcm?version=2#hit',
		expected: 'snare.pcm?version=2#hit',
	},
	{
		base: 'https://assets.example/samples/',
		selected: 'https://assets.example/samples/drums/kick%20take.pcm',
		expected: 'drums/kick%20take.pcm',
	},
	{
		base: 'https://assets.example/samples/',
		selected: 'https://assets.example/samples/kick:alternate.pcm',
		expected: './kick:alternate.pcm',
	},
	{
		base: 'https://assets.example/samples/',
		selected: 'https://assets.example/samples//snare.pcm',
		expected: './/snare.pcm',
	},
	{
		base: '/samples',
		selected: 'https://editor.example/samples/snare.pcm',
		expected: 'snare.pcm',
	},
	{
		base: './samples',
		selected: 'https://editor.example/editor/samples/snare.pcm',
		expected: 'snare.pcm',
	},
	{
		base: 'https://ASSETS.EXAMPLE:443/samples/',
		selected: 'https://assets.example/samples/snare.pcm',
		expected: 'snare.pcm',
	},
	{
		base: 'https://assets.example/samples/',
		selected: 'https://assets.example/samples-other/snare.pcm',
		expected: 'https://assets.example/samples-other/snare.pcm',
	},
	{
		base: 'https://assets.example/samples/',
		selected: 'https://other.example/samples/snare.pcm',
		expected: 'https://other.example/samples/snare.pcm',
	},
])('shortens an absolute selection $selected only within base $base', ({ base, selected, expected }) => {
	const reference = resolvePickedLoadReference(
		'https://assets.example/catalog/kick.pcm',
		{ directoryUrl: 'https://assets.example/catalog/' },
		selected,
		base
	);
	expect(reference).toBe(expected);
	expect(resolveLoadUrl(reference, base)).toBe(selected);
});
