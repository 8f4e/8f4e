import { describe, expect, it } from 'vitest';
import { resolveGlobalEditorDirectives } from './resolveGlobalEditorDirectives';

describe('global editor directives', () => {
	it('ignores unrelated block directives', () => {
		const result = resolveGlobalEditorDirectives([
			{
				projectPath: '',
				creationIndex: 0,
				name: 'test',
				blockType: 'note',
				parsedDirectives: [
					{
						name: 'unknown',
						args: ['x'],
						sourceLineIndex: 0,
						sourceLine: '; @unknown x',
						isTrailing: false,
					},
				],
			},
		]);

		expect(result.configEntries).toEqual([]);
		expect(result.initialMode).toBeUndefined();
		expect(result.errors).toEqual([]);
	});
});
