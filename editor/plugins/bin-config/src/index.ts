import type { EditorPlugin } from '@8f4e/editor-core';

/** Registers the group-local namespace for binary config values. */
export const binConfigPlugin: EditorPlugin = {
	id: 'bin-config',
	setup: ({ store }) =>
		store.registerConfigSchemas({
			bin: {
				root: 'bin',
				scope: 'group',
				schema: {
					type: 'object',
					properties: {},
					additionalProperties: { oneOf: [{ type: 'string' }, { type: 'binary' }] },
				},
			},
		}),
};
