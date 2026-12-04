import type { EditorConfigProvider, ParsedDirectiveRecord } from '@8f4e/editor-state-types';
import { describe, expect, it } from 'vitest';
import {
	collectBlockRuntimeDirectives,
	mergeProjectRuntimeDirectives,
	type RuntimeDirectiveSource,
} from './collectProjectRuntimeDirectives';

function collectProjectRuntimeDirectives(
	sources: RuntimeDirectiveSource[],
	providers: ReadonlyMap<string, EditorConfigProvider>
) {
	return mergeProjectRuntimeDirectives(sources.map(source => collectBlockRuntimeDirectives(source, providers)));
}

function source(parsedDirectives: ParsedDirectiveRecord[], readOnly = false): RuntimeDirectiveSource {
	return {
		groupPath: 'outer',
		block: {
			readOnly,
			projectPath: 'outer',
			creationIndex: 17,
			name: 'example',
			blockType: 'module',
			parsedDirectives,
		},
	};
}

function directive(name: string, value: string, sourceLineIndex: number): ParsedDirectiveRecord {
	return { name, args: [value], sourceLineIndex, isTrailing: false };
}

function provider(name: string, writable = false): EditorConfigProvider {
	return {
		diagnosticLabel: `@${name}`,
		collect: ({ directives }) => ({
			entries: directives
				.filter(record => record.name === name)
				.map(record => ({
					path: `settings.${name}`,
					value: record.args[0],
					sourceLineIndex: record.sourceLineIndex,
				})),
		}),
		...(writable ? { write: () => true } : {}),
	};
}

describe('project runtime directives', () => {
	it('ignores unrelated block directives', () => {
		const result = collectProjectRuntimeDirectives([source([directive('unknown', 'x', 0)])], new Map());

		expect(result.configEntries).toEqual([]);
		expect(result.initialMode).toBeUndefined();
		expect(result.errors).toEqual([]);
	});

	it('collects provider entries in source order and attaches their scope and module metadata', () => {
		const result = collectProjectRuntimeDirectives(
			[source([directive('first', 'one', 2), directive('second', 'two', 4)])],
			new Map([
				['second', provider('second')],
				['first', provider('first', true)],
			])
		);
		const location = { groupPath: 'outer', moduleId: 'outer/example', codeBlockId: 17 };
		expect(result.configEntries).toEqual([
			{
				...location,
				providerId: 'first',
				diagnosticLabel: '@first',
				writable: true,
				path: 'settings.first',
				value: 'one',
				sourceLineIndex: 2,
			},
			{
				...location,
				providerId: 'second',
				diagnosticLabel: '@second',
				writable: false,
				path: 'settings.second',
				value: 'two',
				sourceLineIndex: 4,
			},
		]);
		expect(result.errors).toEqual([]);
	});

	it('attaches provider diagnostics to their block and excludes unresolved long arguments', () => {
		const invalid: EditorConfigProvider = {
			diagnosticLabel: '@invalid',
			collect: ({ directives }) => ({
				entries: [],
				errors: directives
					.filter(record => record.name === 'invalid')
					.map(record => ({
						sourceLineIndex: record.sourceLineIndex,
						message: 'invalid value',
					})),
			}),
		};
		const result = collectProjectRuntimeDirectives(
			[
				source(
					[directive('invalid', 'bad', 1), directive('invalid', '[long:4]', 2), directive('good', 'value', 3)],
					true
				),
			],
			new Map([
				['invalid', invalid],
				['good', provider('good', true)],
			])
		);
		expect(result.errors).toEqual([
			{ codeBlockId: 17, lineNumber: 1, message: 'invalid value' },
			{ codeBlockId: 17, lineNumber: 2, message: 'Unknown directive argument [long:4]' },
		]);
		expect(result.configEntries).toEqual([
			expect.objectContaining({ providerId: 'good', writable: false, value: 'value' }),
		]);
	});
});
