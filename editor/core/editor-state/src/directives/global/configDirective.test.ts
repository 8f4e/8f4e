import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import type { EditorConfigProvider } from '@8f4e/editor-state-types';
import { describe, expect, it } from 'vitest';
import getCodeBlockNameFromSource from '../../project/blocks/getCodeBlockNameFromSource';
import getCodeBlockTypeFromSource from '../../project/blocks/getCodeBlockTypeFromSource';
import { parseBlockDirectives } from '../parseBlockDirectives';
import { collectProjectRuntimeDirectives, type RuntimeDirectiveSource } from './collectProjectRuntimeDirectives';

const providers = new Map<string, EditorConfigProvider>();
configDirectivePlugin.setup({
	store: {
		registerConfigProvider: (id, provider) => {
			providers.set(id, provider);
			return { refresh: () => {}, dispose: () => {} };
		},
		projectTransactions: { setDirectiveArguments: () => false },
	},
});
const collect = (sources: RuntimeDirectiveSource[]) => collectProjectRuntimeDirectives(sources, providers);
const providerFields = { providerId: 'config-directive', writable: true, diagnosticLabel: '@config' };

function createParsedBlock(code: string[], name?: string, projectPath = '') {
	return {
		groupPath: projectPath,
		block: {
			readOnly: false,
			projectPath,
			creationIndex: 0,
			parsedDirectives: parseBlockDirectives(code),
			name: name ?? getCodeBlockNameFromSource(code),
			blockType: getCodeBlockTypeFromSource(code),
		},
	};
}

describe('@config directive', () => {
	it('records config entries for validation and resolution', () => {
		const result = collect([
			createParsedBlock([
				'module a',
				'; @config testSetting sample',
				'; @config settings.first #112233',
				'; @config settings.second #010203',
				'moduleEnd',
			]),
		]);

		expect(result.configEntries).toEqual([
			{
				...providerFields,
				path: 'testSetting',
				value: 'sample',
				groupPath: '',
				sourceLineIndex: 1,
				codeBlockId: 0,
				moduleId: 'a',
			},
			{
				...providerFields,
				path: 'settings.first',
				value: '#112233',
				groupPath: '',
				sourceLineIndex: 2,
				codeBlockId: 0,
				moduleId: 'a',
			},
			{
				...providerFields,
				path: 'settings.second',
				value: '#010203',
				groupPath: '',
				sourceLineIndex: 3,
				codeBlockId: 0,
				moduleId: 'a',
			},
		]);
		expect(result.errors).toEqual([]);
	});

	it('records config entries with dash continuation arguments', () => {
		const result = collect([
			createParsedBlock(['module a', '; @config', '; - settings.target', '; - frame:buffer', 'moduleEnd']),
		]);

		expect(result.configEntries).toEqual([
			{
				...providerFields,
				path: 'settings.target',
				value: 'frame:buffer',
				groupPath: '',
				sourceLineIndex: 1,
				codeBlockId: 0,
				moduleId: 'a',
			},
		]);
		expect(result.errors).toEqual([]);
	});

	it('records the current module for config entries', () => {
		const result = collect([
			createParsedBlock(['module example', '; @config custom.target buffer', 'moduleEnd'], 'example', 'outer'),
		]);

		expect(result.configEntries).toEqual([
			{
				...providerFields,
				path: 'custom.target',
				value: 'buffer',
				groupPath: 'outer',
				sourceLineIndex: 1,
				codeBlockId: 0,
				moduleId: 'outer/example',
			},
		]);
		expect(result.errors).toEqual([]);
	});

	it('lets validators handle path-specific meaning', () => {
		const result = collect([
			createParsedBlock([
				'module a',
				'; @config testSetting tiny',
				'; @config blockScale 4',
				'; @config settings.first ???',
				'moduleEnd',
			]),
		]);

		expect(result.configEntries).toEqual([
			{
				...providerFields,
				path: 'testSetting',
				value: 'tiny',
				groupPath: '',
				sourceLineIndex: 1,
				codeBlockId: 0,
				moduleId: 'a',
			},
			{
				...providerFields,
				path: 'blockScale',
				value: '4',
				groupPath: '',
				sourceLineIndex: 2,
				codeBlockId: 0,
				moduleId: 'a',
			},
			{
				...providerFields,
				path: 'settings.first',
				value: '???',
				groupPath: '',
				sourceLineIndex: 3,
				codeBlockId: 0,
				moduleId: 'a',
			},
		]);
		expect(result.errors).toEqual([]);
	});

	it('requires exactly a path and value', () => {
		const result = collect([
			createParsedBlock([
				'module a',
				'; @config',
				'; @config testSetting',
				'; @config testSetting sample extra',
				'moduleEnd',
			]),
		]);

		expect(result.configEntries).toEqual([]);
		expect(result.errors).toEqual(
			[1, 2, 3].map(lineNumber => ({
				codeBlockId: 0,
				lineNumber,
				message: '@config requires exactly 2 arguments: <path> <value>',
			}))
		);
	});
});
