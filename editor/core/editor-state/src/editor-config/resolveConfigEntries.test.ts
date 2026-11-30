import type {
	EditorConfigEntry,
	EditorConfigSchemaContributionRegistry,
	JSONSchemaLike,
} from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import { resolveEditorConfigEntries } from './resolveConfigEntries';

function entry(path: string, value: string): EditorConfigEntry {
	return {
		path,
		value,
		sourceLineIndex: 1,
		codeBlockId: 0,
	};
}

describe('editor config schema resolution', () => {
	const registry: EditorConfigSchemaContributionRegistry = {
		language: {
			root: 'language',
			schema: { type: 'string' },
			validateValue: configEntry =>
				configEntry.value === 'sample' ? undefined : `unsupported language '${configEntry.value}'`,
		},
		settings: {
			root: 'settings',
			schema: { type: 'object', properties: { label: { type: 'string' } } },
			validateValue: configEntry =>
				configEntry.value !== 'invalid' ? undefined : `invalid settings value '${configEntry.value}'`,
		},
	};

	it('validates known config paths', () => {
		expect(
			resolveEditorConfigEntries([entry('language', 'sample'), entry('settings.label', 'example')], registry).errors
		).toEqual([]);
	});

	it('returns diagnostics from feature-specific schema validation', () => {
		const { errors } = resolveEditorConfigEntries(
			[entry('language', 'invalid'), entry('settings.label', 'invalid')],
			registry
		);

		expect(errors).toHaveLength(2);
		expect(errors[0].message).toBe("unsupported language 'invalid'");
		expect(errors[1].message).toBe("invalid settings value 'invalid'");
	});

	it('reports unknown config paths with suggestions across registered features', () => {
		const { errors } = resolveEditorConfigEntries(
			[entry('languag', 'sample'), entry('setings.label', 'example')],
			registry
		);

		expect(errors).toHaveLength(2);
		expect(errors[0].message).toContain("unknown config path 'languag'");
		expect(errors[0].message).toContain("Did you mean 'language'?");
		expect(errors[1].message).toContain("unknown config path 'setings.label'");
		expect(errors[1].message).toContain("Did you mean 'settings.label'?");
	});

	it('resolves valid entries and returns diagnostics with source locations in order', () => {
		expect(
			resolveEditorConfigEntries(
				[
					entry('language', 'sample'),
					entry('settings.label', 'example'),
					{ ...entry('language', 'invalid'), sourceLineIndex: 4, codeBlockId: 7 },
					{ ...entry('languag', 'value'), sourceLineIndex: 9, codeBlockId: 8 },
				],
				registry
			)
		).toEqual({
			config: {
				language: 'sample',
				settings: {
					label: 'example',
				},
			},
			errors: [
				{ lineNumber: 4, message: "unsupported language 'invalid'", codeBlockId: 7 },
				{
					lineNumber: 9,
					message: "@config: unknown config path 'languag' Did you mean 'language'?",
					codeBlockId: 8,
				},
			],
		});
	});

	it('uses last-write-wins for duplicate valid paths', () => {
		expect(
			resolveEditorConfigEntries(
				[entry('settings.label', 'first'), entry('settings.label', 'second'), entry('settings.label', 'invalid')],
				registry
			).config
		).toEqual({
			settings: {
				label: 'second',
			},
		});
	});

	it('looks up each matching schema once and only builds path suggestions for unknown paths', () => {
		const count = vi.fn(() => ({ type: 'integer' }) satisfies JSONSchemaLike);
		const validate = vi.fn((configEntry: EditorConfigEntry) =>
			Number.isInteger(Number(configEntry.value)) ? undefined : 'invalid count'
		);
		const unrelatedProperties = vi.fn(() => ({ label: { type: 'string' } }) satisfies Record<string, JSONSchemaLike>);
		const typedRegistry: EditorConfigSchemaContributionRegistry = {
			settings: {
				root: 'settings',
				schema: {
					type: 'object',
					properties: {
						get count() {
							return count();
						},
					},
				},
				validateValue: validate,
			},
			unrelated: {
				root: 'unrelated',
				schema: {
					type: 'object',
					get properties() {
						return unrelatedProperties();
					},
				},
			},
		};
		const validEntry = entry('settings.count', '120');
		const invalidEntry = entry('settings.count', 'invalid');
		expect(resolveEditorConfigEntries([validEntry, invalidEntry], typedRegistry)).toEqual({
			config: { settings: { count: 120 } },
			errors: [{ lineNumber: 1, message: 'invalid count', codeBlockId: 0 }],
		});
		expect(count).toHaveBeenCalledTimes(2);
		expect(validate.mock.calls.map(([configEntry]) => configEntry)).toEqual([validEntry, invalidEntry]);
		expect(unrelatedProperties).not.toHaveBeenCalled();

		const { errors } = resolveEditorConfigEntries([entry('unrelatd.label', 'test')], typedRegistry);
		expect(errors[0].message).toContain("Did you mean 'unrelated.label'?");
		expect(unrelatedProperties).toHaveBeenCalledOnce();
	});

	it('prefers host and plugin roots over built-in fallbacks even for missing nested paths', () => {
		const withFallbacks: EditorConfigSchemaContributionRegistry = {
			'builtin:export': {
				root: 'export',
				schema: { type: 'object', properties: { fileName: { type: 'string' } } },
			},
			host: {
				root: 'export',
				schema: { type: 'object', properties: { format: { type: 'string' } } },
			},
			plugin: {
				root: 'export',
				schema: { type: 'object', properties: { format: { type: 'boolean' }, enabled: { type: 'boolean' } } },
			},
		};
		const { config, errors } = resolveEditorConfigEntries(
			[entry('export.format', 'false'), entry('export.enabled', 'true'), entry('export.fileName', 'project')],
			withFallbacks
		);
		expect(config).toEqual({ export: { format: 'false', enabled: true } });
		expect(errors).toHaveLength(1);
		expect(errors[0].message).toBe("@config: unknown config path 'export.fileName'");
	});

	it('still accepts raw values under permissive contributed roots', () => {
		expect(
			resolveEditorConfigEntries([entry('plugin.nested.option', 'true')], {
				plugin: { root: 'plugin', schema: { type: 'object' } },
			})
		).toEqual({ config: { plugin: { nested: { option: 'true' } } }, errors: [] });
	});
});

describe('schema validator diagnostics', () => {
	const settings = {
		root: 'settings',
		schema: {
			type: 'object',
			properties: {
				mode: { type: 'string', enum: ['enabled', 'disabled'] },
				count: { type: 'integer', enum: [1, 2] },
			},
		},
	} satisfies EditorConfigSchemaContributionRegistry[string];
	const diagnose = (configEntry: EditorConfigEntry) =>
		resolveEditorConfigEntries([configEntry], { 'builtin:settings': settings }).errors[0]?.message;

	it('suggests a declared enum value for misspelled string values', () => {
		expect(diagnose(entry('settings.mode', 'enabld'))).toBe(
			"@config settings.mode: invalid value 'enabld' Did you mean 'enabled'?"
		);
	});

	it('suggests a declared schema path for unknown paths', () => {
		expect(diagnose(entry('settings.moe', 'enabled'))).toBe(
			"@config: unknown config path 'settings.moe' Did you mean 'settings.mode'?"
		);
	});

	it('reports invalid numeric enum values without string suggestions', () => {
		expect(diagnose(entry('settings.count', '3'))).toBe("@config settings.count: invalid value '3'");
	});
});
