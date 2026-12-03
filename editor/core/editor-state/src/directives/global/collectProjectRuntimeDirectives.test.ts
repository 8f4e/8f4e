import { describe, expect, it } from 'vitest';
import { collectProjectRuntimeDirectives } from './collectProjectRuntimeDirectives';

describe('project runtime directives', () => {
	it('ignores unrelated block directives', () => {
		const result = collectProjectRuntimeDirectives(
			[
				{
					groupPath: '',
					block: {
						readOnly: false,
						projectPath: '',
						creationIndex: 0,
						name: 'test',
						blockType: 'note',
						parsedDirectives: [
							{
								name: 'unknown',
								args: ['x'],
								sourceLineIndex: 0,
								isTrailing: false,
							},
						],
					},
				},
			],
			new Map()
		);

		expect(result.configEntries).toEqual([]);
		expect(result.initialMode).toBeUndefined();
		expect(result.errors).toEqual([]);
	});
});
