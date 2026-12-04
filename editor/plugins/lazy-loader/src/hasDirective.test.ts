import { parseBlockDirectives } from '@8f4e/editor-state';
import { describe, expect, it } from 'vitest';
import { hasDirective, hasDirectivePath } from './hasDirective';

describe('cached directive signals', () => {
	it('matches dotted first-argument paths only for the selected directive names', () => {
		const directives = parseBlockDirectives([
			'; @settings customSettings.enabled false',
			'; @settings customSettingsExtra.enabled true',
			'; @settings otherRoot',
			'; @remote assets.kick source',
			'; @unrelated ignored.path value',
			'; @settings field secondArgument.path',
		]);
		const names = ['settings', 'remote'];
		expect(hasDirectivePath(directives, names, 'customSettings')).toBe(true);
		expect(hasDirectivePath(directives, names, 'otherRoot')).toBe(true);
		expect(hasDirectivePath(directives, names, 'assets')).toBe(true);
		expect(hasDirectivePath(directives, ['settings'], 'assets')).toBe(false);
		expect(hasDirectivePath(directives, names, 'custom')).toBe(false);
		expect(hasDirectivePath(directives, names, 'ignored')).toBe(false);
		expect(hasDirectivePath(directives, names, 'secondArgument')).toBe(false);
		expect(hasDirectivePath(directives, names, 'missing')).toBe(false);
	});

	it('matches trailing directives and ignores directive-like arguments, plain mentions or partial names', () => {
		expect(hasDirective(parseBlockDirectives(['; @other @custom 4']), 'custom')).toBe(false);
		expect(hasDirective(parseBlockDirectives(['; @other', '; @custom 4']), 'custom')).toBe(true);
		expect(hasDirective(parseBlockDirectives(['int value 0 ; @custom']), 'custom')).toBe(true);
		expect(hasDirective(parseBlockDirectives(['; documentation mentions @custom', '; @customExtra']), 'custom')).toBe(
			false
		);
	});
});
