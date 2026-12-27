import type {
	EditorConfigEntry,
	EditorConfigSchemaContributionRegistry,
	JSONSchemaLike,
} from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import type { ProvidedConfigEntry } from './configProviders';
import { createEditorConfigResolver } from './resolveConfigEntries';

const resolveEditorConfigEntries = createEditorConfigResolver();

function entry(path: string, value: string): ProvidedConfigEntry {
	return {
		providerId: 'test',
		writable: true,
		diagnosticLabel: '@config',
		path,
		value,
		groupPath: '',
		sourceLineIndex: 1,
		codeBlockId: 0,
		projectPath: '',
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
			sources: {
				global: {
					language: { providerId: 'test', writable: true, codeBlockId: 0, sourceLineIndex: 1, value: 'sample' },
					'settings.label': {
						providerId: 'test',
						writable: true,
						codeBlockId: 0,
						sourceLineIndex: 1,
						value: 'example',
					},
				},
				byGroupPath: {},
			},
			errors: [
				{ lineNumber: 4, message: "unsupported language 'invalid'", codeBlockId: 7, projectPath: '' },
				{
					lineNumber: 9,
					message: "@config: unknown config path 'languag' Did you mean 'language'?",
					codeBlockId: 8,
					projectPath: '',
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
			sources: {
				global: {
					'settings.count': { providerId: 'test', writable: true, codeBlockId: 0, sourceLineIndex: 1, value: 120 },
				},
				byGroupPath: {},
			},
			errors: [{ lineNumber: 1, message: 'invalid count', codeBlockId: 0, projectPath: '' }],
		});
		expect(count).toHaveBeenCalledTimes(2);
		expect(validate.mock.calls.map(([configEntry]) => configEntry)).toEqual([validEntry, invalidEntry]);
		expect(unrelatedProperties).not.toHaveBeenCalled();

		const { errors } = resolveEditorConfigEntries([entry('unrelatd.label', 'test')], typedRegistry);
		expect(errors[0].message).toContain("Did you mean 'unrelated.label'?");
		expect(unrelatedProperties).toHaveBeenCalledOnce();
	});

	it('resolves disjoint nested namespaces under the same parent', () => {
		const { config, errors } = resolveEditorConfigEntries(
			[entry('preview.width', '320'), entry('preview.name', 'project')],
			{
				size: { root: 'preview.width', schema: { type: 'integer' } },
				name: { root: 'preview.name', schema: { type: 'string' } },
			}
		);
		expect(config).toEqual({ preview: { width: 320, name: 'project' } });
		expect(errors).toEqual([]);
	});

	it.each([{}, { additionalProperties: true }])(
		'rejects undeclared descendant paths under object schemas (%j)',
		extra => {
			const result = resolveEditorConfigEntries([entry('plugin.nested.option', 'true')], {
				plugin: { root: 'plugin', schema: { type: 'object', ...extra } },
			});
			expect(result.config).toEqual({});
			expect(result.sources.global).toEqual({});
			expect(result.errors).toEqual([
				{
					lineNumber: 1,
					codeBlockId: 0,
					projectPath: '',
					message: "@config: unknown config path 'plugin.nested.option'",
				},
			]);
		}
	);

	it('accepts and parses only the declared paths of a typed open map', () => {
		const result = resolveEditorConfigEntries(
			[entry('plugin.enabled', 'true'), entry('plugin.nested.option', 'true')],
			{
				plugin: { root: 'plugin', schema: { type: 'object', additionalProperties: { type: 'boolean' } } },
			}
		);
		expect(result.config).toEqual({ plugin: { enabled: true } });
		expect(result.sources.global['plugin.enabled']?.value).toBe(true);
		expect(result.errors).toEqual([
			expect.objectContaining({ message: expect.stringContaining("unknown config path 'plugin.nested.option'") }),
		]);
	});

	it('retains the last effective leaf independently for every scope, rejecting namespace values and leaf descendants', () => {
		const { config, sources, errors } = resolveEditorConfigEntries(
			[
				entry('plugin.path', 'first'),
				entry('plugin.path.child', 'invalid'),
				{ ...entry('plugin.path', 'final'), codeBlockId: 3 },
				{ ...entry('assets.kick', 'root'), codeBlockId: 4 },
				{ ...entry('assets.kick', 'other'), groupPath: 'nested', codeBlockId: 5 },
				{ ...entry('assets.kick', 'other'), groupPath: 'nested', codeBlockId: 6 },
				{ ...entry('groupSettings.path.child', 'first'), groupPath: 'nested', codeBlockId: 7 },
				{ ...entry('groupSettings.path', 'invalid parent'), groupPath: 'nested', codeBlockId: 8 },
				{ ...entry('groupSettings.path.other', 'final'), groupPath: 'nested', codeBlockId: 9 },
			],
			{
				plugin: { root: 'plugin', schema: { type: 'object', properties: { path: { type: 'string' } } } },
				assets: {
					root: 'assets',
					scope: 'group',
					schema: { type: 'object', additionalProperties: { type: 'string' } },
				},
				groupSettings: {
					root: 'groupSettings',
					scope: 'group',
					schema: {
						type: 'object',
						properties: { path: { type: 'object', additionalProperties: { type: 'string' } } },
					},
				},
			}
		);
		expect(config).toEqual({ plugin: { path: 'final' } });
		expect(errors.map(error => error.message)).toEqual([
			expect.stringContaining("unknown config path 'plugin.path.child'"),
			'@config groupSettings.path: expected nested config values',
		]);
		expect(sources).toEqual({
			global: {
				'plugin.path': { providerId: 'test', writable: true, codeBlockId: 3, sourceLineIndex: 1, value: 'final' },
			},
			byGroupPath: {
				'': {
					'assets.kick': { providerId: 'test', writable: true, codeBlockId: 4, sourceLineIndex: 1, value: 'root' },
				},
				nested: {
					'assets.kick': { providerId: 'test', writable: true, codeBlockId: 6, sourceLineIndex: 1, value: 'other' },
					'groupSettings.path.child': {
						providerId: 'test',
						writable: true,
						codeBlockId: 7,
						sourceLineIndex: 1,
						value: 'first',
					},
					'groupSettings.path.other': {
						providerId: 'test',
						writable: true,
						codeBlockId: 9,
						sourceLineIndex: 1,
						value: 'final',
					},
				},
			},
		});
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
	const diagnose = (configEntry: ProvidedConfigEntry) =>
		resolveEditorConfigEntries([configEntry], { settings }).errors[0]?.message;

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
