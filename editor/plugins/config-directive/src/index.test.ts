import type { EditorCodeBlock, EditorConfigProvider, ProjectTransactions } from '@8f4e/editor-state-types';
import { expect, it, vi } from 'vitest';
import { configDirectivePlugin } from './index';

it('registers the directive provider and writes its value argument through project transactions', () => {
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
	const directive = { name: 'config', args: ['bin.kick', 'AQIDBA=='], sourceLineIndex: 2, isTrailing: false };
	const block = {
		creationIndex: 7,
		projectPath: '',
		name: 'example',
		blockType: 'note',
		readOnly: false,
		parsedDirectives: [directive],
	} as EditorCodeBlock;
	expect(registeredProvider.collect({ block, groupPath: '', directives: block.parsedDirectives })).toEqual({
		entries: [{ path: 'bin.kick', value: 'AQIDBA==', sourceLineIndex: 2 }],
		errors: [],
	});
	expect(
		registeredProvider.collect({ block, groupPath: '', directives: [{ ...directive, args: ['bin.kick'] }] })
	).toEqual({
		entries: [],
		errors: [{ sourceLineIndex: 2, message: '@config requires exactly 2 arguments: <path> <value>' }],
	});
	expect(
		registeredProvider.write!(
			block,
			{ providerId: 'config-directive', writable: true, codeBlockId: 7, sourceLineIndex: 2, value: 'AQIDBA==' },
			'AgIDBA=='
		)
	).toBe(true);
	expect(setDirectiveArguments).toHaveBeenCalledWith([
		{ codeBlock: block, directive, argumentIndex: 1, value: 'AgIDBA==' },
	]);
	uninstall();
	expect(dispose).toHaveBeenCalledOnce();
});
