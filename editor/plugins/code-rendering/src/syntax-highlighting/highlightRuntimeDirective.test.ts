import { describe, expect, it } from 'vitest';
import highlightRuntimeDirective from './highlightRuntimeDirective';

describe('highlightRuntimeDirective', () => {
	it('switches only runtime directive markers back to code color', () => {
		const line = '; @pos 10 20';
		const colors = new Array(line.length).fill(undefined);
		colors[0] = 'comment';

		highlightRuntimeDirective([2], colors, 'code', 'comment');

		expect(colors[0]).toBe('comment');
		expect(colors[2]).toBe('code');
		expect(colors[3]).toBe('comment');
	});

	it('colors marker-like tokens in trailing directive arguments', () => {
		const line = 'push 1 ; @watch counter @testDirective';
		const colors = new Array(line.length).fill(undefined);
		colors[7] = 'comment';

		highlightRuntimeDirective([9, 24], colors, 'code', 'comment');

		expect(colors[9]).toBe('code');
		expect(colors[10]).toBe('comment');
		expect(colors[24]).toBe('code');
		expect(colors[25]).toBe('comment');
	});
});
