import type { EditorConfigProviderSource } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createFifoEventDispatcher } from '~/__tests__/helpers/fifoEventDispatcher';
import { resolveConfigSource, resolveConfigValue } from '../index';
import initializeEditorState from '../initializeEditorState';

function setup() {
	const events = createFifoEventDispatcher();
	const store = initializeEditorState(events, { callbacks: {} });
	onTestFinished(store.dispose);
	const state = store.getState();
	const load = (source: string) => store.projectTransactions.load(parseProjectSource(`8f4e/v1\n${source}`));
	const block = (name: string) => state.project.rootLevel.blocks.find(block => block.name === name)!;
	let offset = 0;
	const collect = vi.fn(({ directives }: EditorConfigProviderSource) => ({
		entries: directives
			.filter(directive => directive.name === 'remote')
			.map(directive => ({
				path: directive.args[0],
				value: String(Number(directive.args[1]) + offset),
				sourceLineIndex: directive.sourceLineIndex,
			})),
	}));
	const provider = store.registerConfigProvider('remote', { diagnosticLabel: '@remote', collect });
	const validate = vi.fn(() => undefined);
	const registerSchema = () =>
		store.registerConfigSchemas({
			settings: {
				root: 'settings',
				scope: 'group',
				schema: { type: 'object', additionalProperties: { type: 'integer' } },
				validateValue: validate,
			},
		});
	return {
		store,
		state,
		events,
		load,
		block,
		collect,
		validate,
		provider,
		registerSchema,
		setOffset: (value: number) => {
			offset = value;
		},
	};
}

it('reuses unchanged block contributions instead of collecting or validating the full project for ordinary edits', () => {
	const test = setup();
	test.registerSchema();
	const count = 128;
	test.load(
		Array.from({ length: count }, (_, index) =>
			[
				`note item${index}`,
				`; @pos ${index} 0`,
				`; @remote settings.value${index} ${index}`,
				'; ordinary comment',
				'noteEnd',
			].join('\n')
		).join('\n')
	);
	expect(test.collect).toHaveBeenCalledTimes(count);
	expect(test.validate).toHaveBeenCalledTimes(count);
	const block = test.block('item64');
	const edit = (transform: (line: string) => string) =>
		test.store.projectTransactions.apply({ updates: [{ codeBlock: block, code: block.code.map(transform) }] });
	test.collect.mockClear();
	test.validate.mockClear();
	edit(line => line.replace('ordinary comment', 'another comment'));
	expect(test.collect).not.toHaveBeenCalled();
	expect(test.validate).not.toHaveBeenCalled();

	edit(line => line.replace('; another comment', '; @future 1'));
	expect(test.collect).toHaveBeenCalledOnce();
	expect(test.collect.mock.calls[0][0].block).toBe(block);
	expect(test.validate).not.toHaveBeenCalled();

	test.collect.mockClear();
	edit(line => line.replace('settings.value64 64', 'settings.value64 999'));
	expect(test.collect).toHaveBeenCalledOnce();
	expect(test.collect.mock.calls[0][0].block).toBe(block);
	expect(test.validate).toHaveBeenCalledTimes(count);
	expect(resolveConfigValue(test.state, '', 'settings.value64')).toBe(999);
	expect(resolveConfigValue(test.state, '', 'settings.value63')).toBe(63);
	expect(resolveConfigValue(test.state, '', 'settings.value65')).toBe(65);
});

it('rebuilds for spatial, group, schema, provider, restoration and replacement changes', () => {
	const test = setup();
	test.load(`note first
; @pos 1 0
; @remote settings.value 1
noteEnd
note second
; @pos 2 0
; @remote settings.value 2
noteEnd
entry main
group patch
; @remote settings.value 3
groupEnd
entryEnd`);
	expect(test.collect).toHaveBeenCalledTimes(3);
	expect(test.state.codeErrors['runtime-directives']).toHaveLength(3);
	test.collect.mockClear();
	const unregister = test.registerSchema();
	expect(test.collect).toHaveBeenCalledTimes(3);
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
	const value = (group: string) => resolveConfigValue(test.state, group, 'settings.value');
	expect(value('')).toBe(2);
	expect(value('patch')).toBe(3);
	const snapshot = test.store.projectTransactions.capture();

	const first = test.block('first');
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: first, code: first.code.map(line => line.replace('@pos 1 0', '@pos 4 0')) }],
	});
	expect(value('')).toBe(1);
	expect(resolveConfigSource(test.state, '', 'settings.value')?.codeBlockId).toBe(first.creationIndex);

	const group = test.block('patch');
	test.store.projectTransactions.apply({
		updates: [{ codeBlock: group, code: group.code.map(line => line.replace('group patch', 'group renamed')) }],
	});
	expect(value('patch')).toBeUndefined();
	expect(value('renamed')).toBe(3);

	test.collect.mockClear();
	test.setOffset(10);
	test.provider.refresh();
	expect(test.collect).toHaveBeenCalledTimes(3);
	expect(value('')).toBe(11);
	expect(value('renamed')).toBe(13);

	test.store.projectTransactions.restore(snapshot);
	expect(value('')).toBe(12);
	expect(value('patch')).toBe(13);
	expect(value('renamed')).toBeUndefined();
	const winner = test.block('second');
	test.store.projectTransactions.apply({ deletes: [winner] });
	expect(value('')).toBe(11);
	test.load('note replacement\n; @remote settings.value 9\nnoteEnd');
	expect(value('')).toBe(19);
	expect(value('patch')).toBeUndefined();
	unregister();
	expect(value('')).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives']).toHaveLength(1);
	test.provider.dispose();
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
});
