import type { EditorConfigEntry, EditorConfigValidatorRegistry } from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import { resolveEditorConfigEntries } from './resolveConfigEntries';
import { createSchemaEditorConfigValidator } from './schemaValidator';

function entry(path: string, value: string): EditorConfigEntry {
	return {
		path,
		value,
		sourceLineIndex: 1,
		codeBlockId: 0,
	};
}

describe('editor config validators', () => {
	const registry: EditorConfigValidatorRegistry = {
		language: {
			knownPaths: ['language'],
			matches: path => path === 'language',
			validate: configEntry =>
				configEntry.value === 'sample' ? undefined : `unsupported language '${configEntry.value}'`,
		},
		settings: {
			knownPaths: ['settings.label'],
			matches: path => path.startsWith('settings.'),
			validate: configEntry =>
				configEntry.value !== 'invalid' ? undefined : `invalid settings value '${configEntry.value}'`,
		},
	};

	it('validates known config paths', () => {
		expect(
			resolveEditorConfigEntries([entry('language', 'sample'), entry('settings.label', 'example')], registry).errors
		).toEqual([]);
	});

	it('returns errors from supplied validators', () => {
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

	it('matches and validates each entry once and parses only valid entries', () => {
		const matches = vi.fn((path: string) => path === 'exampleCount');
		const validate = vi.fn((configEntry: EditorConfigEntry) =>
			Number.isInteger(Number(configEntry.value)) ? undefined : 'invalid count'
		);
		const parse = vi.fn((configEntry: EditorConfigEntry) => Number(configEntry.value));
		const typedRegistry: EditorConfigValidatorRegistry = {
			exampleCount: {
				knownPaths: ['exampleCount'],
				matches,
				validate,
				parse,
			},
		};
		const validEntry = entry('exampleCount', '120');
		const invalidEntry = entry('exampleCount', 'invalid');
		expect(resolveEditorConfigEntries([validEntry, invalidEntry], typedRegistry)).toEqual({
			config: { exampleCount: 120 },
			errors: [{ lineNumber: 1, message: 'invalid count', codeBlockId: 0 }],
		});
		expect(matches).toHaveBeenCalledTimes(2);
		expect(validate.mock.calls).toEqual([[validEntry], [invalidEntry]]);
		expect(parse).toHaveBeenCalledExactlyOnceWith(validEntry);
	});
});

describe('schema validator diagnostics', () => {
	const validator = createSchemaEditorConfigValidator({
		root: 'settings',
		schema: {
			type: 'object',
			properties: {
				mode: { type: 'string', enum: ['enabled', 'disabled'] },
				count: { type: 'integer', enum: [1, 2] },
			},
		},
	});

	it('suggests a declared enum value for misspelled string values', () => {
		expect(validator.validate(entry('settings.mode', 'enabld'))).toBe(
			"@config settings.mode: invalid value 'enabld' Did you mean 'enabled'?"
		);
	});

	it('suggests a declared schema path for unknown paths', () => {
		expect(validator.validate(entry('settings.moe', 'enabled'))).toBe(
			"@config: unknown config path 'settings.moe' Did you mean 'settings.mode'?"
		);
	});

	it('reports invalid numeric enum values without string suggestions', () => {
		expect(validator.validate(entry('settings.count', '3'))).toBe("@config settings.count: invalid value '3'");
	});
});
