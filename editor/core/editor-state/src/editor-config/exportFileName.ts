import type { EditorConfigSchemaContribution } from '@8f4e/editor-state-types';

export const EXPORT_FILE_NAME_CONFIG_PATH = 'export.fileName';

export const exportFileNameSchemaContribution: EditorConfigSchemaContribution = {
	root: 'export',
	schema: {
		type: 'object',
		properties: {
			fileName: { type: 'string' },
		},
		additionalProperties: false,
	},
	validateValue: entry =>
		typeof entry.value !== 'string' || entry.value.length > 0
			? undefined
			: `${entry.diagnosticLabel} ${EXPORT_FILE_NAME_CONFIG_PATH}: file name must be non-empty`,
};
