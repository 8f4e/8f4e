import { describe, expect, it } from 'vitest';

import { EXPORT_FILE_NAME_CONFIG_PATH, exportFileNameSchemaContribution } from './exportFileName';
import { createEditorConfigResolver } from './resolveConfigEntries';

const resolveEditorConfigEntries = createEditorConfigResolver();

const resolve = (value: string) =>
	resolveEditorConfigEntries(
		[
			{
				path: EXPORT_FILE_NAME_CONFIG_PATH,
				value,
				groupPath: '',
				sourceLineIndex: 1,
				codeBlockId: 0,
				providerId: 'test',
				writable: true,
				diagnosticLabel: '@config',
			},
		],
		{
			export: exportFileNameSchemaContribution,
		}
	);

describe('export file name editor config', () => {
	it('validates export file name config path', () => {
		expect(resolve('samplePlayer')).toEqual({
			config: { export: { fileName: 'samplePlayer' } },
			configByGroupPath: {},
			sources: {
				global: {
					'export.fileName': {
						providerId: 'test',
						writable: true,
						codeBlockId: 0,
						sourceLineIndex: 1,
						value: 'samplePlayer',
					},
				},
				byGroupPath: {},
			},
			errors: [],
		});
	});

	it('rejects empty export file names', () => {
		expect(resolve('').errors[0]?.message).toBe('@config export.fileName: file name must be non-empty');
	});
});
