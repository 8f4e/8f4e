import type {
	EditorCodeBlock,
	EditorConfigProvider,
	EditorConfigProviderSource,
	ParsedDirectiveRecord,
	ProjectTransactions,
} from '@8f4e/editor-state-types';
import { expect, it, vi } from 'vitest';
import { configDirectivePlugin } from './index';

function setupProvider() {
	const setDirectiveArguments = vi.fn<ProjectTransactions['setDirectiveArguments']>(() => true);
	const projectTransactions = { setDirectiveArguments };
	let registeredProvider!: EditorConfigProvider;
	const dispose = vi.fn();
	const uninstall = configDirectivePlugin.setup({
		store: {
			projectTransactions,
			registerConfigProvider: (id, provider) => {
				expect(id).toBe('config-directive');
				registeredProvider = provider;
				return { refresh: vi.fn(), dispose };
			},
		},
	});
	return { provider: registeredProvider, setDirectiveArguments, uninstall, dispose };
}

const block = {
	creationIndex: 7,
	projectPath: '',
	name: 'example',
	blockType: 'note',
	readOnly: false,
} satisfies EditorConfigProviderSource['block'];

function directive(args: string[], sourceLineIndex: number, name = 'config'): ParsedDirectiveRecord {
	return { name, args, sourceLineIndex, isTrailing: false };
}

function collect(directives: ParsedDirectiveRecord[]) {
	const { provider } = setupProvider();
	return provider.collect({ block, groupPath: '', directives });
}

it('records config entries in source order without interpreting path-specific values', () => {
	expect(
		collect([
			directive(['testSetting', 'tiny'], 1),
			directive(['ignore'], 2, 'other'),
			directive(['blockScale', '4'], 3),
			directive(['settings.first', '???'], 4),
			directive(['settings.second', '#010203'], 5),
		])
	).toEqual({
		entries: [
			{ path: 'testSetting', value: 'tiny', sourceLineIndex: 1 },
			{ path: 'blockScale', value: '4', sourceLineIndex: 3 },
			{ path: 'settings.first', value: '???', sourceLineIndex: 4 },
			{ path: 'settings.second', value: '#010203', sourceLineIndex: 5 },
		],
		errors: [],
	});
});

it('accepts arguments assembled from dash continuation lines at the directive header', () => {
	// The generic parser produces this record for `; @config`, `; - settings.target`, `; - frame:buffer`.
	expect(collect([directive(['settings.target', 'frame:buffer'], 1)])).toEqual({
		entries: [{ path: 'settings.target', value: 'frame:buffer', sourceLineIndex: 1 }],
		errors: [],
	});
});

it('reports missing or extra arguments at the directive source line', () => {
	expect(
		collect([directive([], 1), directive(['testSetting'], 2), directive(['testSetting', 'sample', 'extra'], 3)])
	).toEqual({
		entries: [],
		errors: [1, 2, 3].map(sourceLineIndex => ({
			sourceLineIndex,
			message: '@config requires exactly 2 arguments: <path> <value>',
		})),
	});
});

it('registers the directive provider and writes its value argument through project transactions', () => {
	const { provider, setDirectiveArguments, uninstall, dispose } = setupProvider();
	const config = directive(['bin.kick', 'AQIDBA=='], 2);
	const parsedDirectives: EditorCodeBlock['parsedDirectives'] = [config];
	const owner = { ...block, parsedDirectives } as EditorCodeBlock;
	expect(
		provider.write!(
			owner,
			{ providerId: 'config-directive', writable: true, codeBlockId: 7, sourceLineIndex: 2, value: 'AQIDBA==' },
			'AgIDBA=='
		)
	).toBe(true);
	expect(setDirectiveArguments).toHaveBeenCalledWith([
		{ codeBlock: owner, directive: config, argumentIndex: 1, value: 'AgIDBA==' },
	]);
	expect(
		provider.write!(
			owner,
			{ providerId: 'config-directive', writable: true, codeBlockId: 7, sourceLineIndex: 2, value: 'AgIDBA==' },
			Uint8Array.of(1, 2)
		)
	).toBe(true);
	expect(setDirectiveArguments).toHaveBeenLastCalledWith([
		{ codeBlock: owner, directive: config, argumentIndex: 1, value: 'AQI=' },
	]);
	const bytes = new Uint8Array(12_289).map((_, index) => index % 256);
	expect(
		provider.write!(
			owner,
			{ providerId: 'config-directive', writable: true, codeBlockId: 7, sourceLineIndex: 2, value: bytes },
			bytes
		)
	).toBe(true);
	expect(setDirectiveArguments).toHaveBeenLastCalledWith([
		{ codeBlock: owner, directive: config, argumentIndex: 1, value: btoa(String.fromCharCode(...bytes)) },
	]);
	uninstall();
	expect(dispose).toHaveBeenCalledOnce();
});
