import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import type { EditorConfigProvider } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createFifoEventDispatcher } from '~/__tests__/helpers/fifoEventDispatcher';
import { serializeToProject } from '../index';
import initializeEditorState from '../initializeEditorState';
import { resolveConfigSource } from './resolveConfigSource';
import { resolveConfigValue } from './resolveConfigValue';

function setup() {
	const store = initializeEditorState(createFifoEventDispatcher(), { callbacks: {} });
	onTestFinished(store.dispose);
	store.registerConfigSchemas({
		data: { root: 'data', scope: 'group', schema: { type: 'object', additionalProperties: { type: 'string' } } },
		global: { root: 'global', schema: { type: 'integer' } },
	});
	const state = store.getState();
	const load = (code: string) => store.projectTransactions.load(parseProjectSource(`8f4e/v1\n${code}`));
	return { store, state, load };
}

it('interprets @config only while its optional provider is installed', () => {
	const { store, state, load } = setup();
	load('note authored\n; @config data.value first\n; @config global 2\nnoteEnd');
	const authored = serializeToProject(state);
	const projectRevision = state.projectChange.revision;
	const compilerRevision = state.compilerInputRevision;
	expect(resolveConfigValue(state, '', 'data.value')).toBeUndefined();
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	const uninstall = configDirectivePlugin.setup({ store });
	expect(resolveConfigSource(state, '', 'data.value')).toMatchObject({
		providerId: 'config-directive',
		writable: true,
		value: 'first',
	});
	expect(state.editorConfig.global).toBe(2);
	expect(serializeToProject(state)).toEqual(authored);
	expect(state.projectChange.revision).toBe(projectRevision);
	expect(state.compilerInputRevision).toBe(compilerRevision);
	expect(store.setConfigValue('', 'global', 5)).toBe(true);
	expect(state.editorConfig.global).toBe(5);
	expect(serializeToProject(state).notes[0].code).toContain('; @config global 5');
	uninstall();
	expect(resolveConfigValue(state, '', 'data.value')).toBeUndefined();
	expect(store.setConfigValue('', 'global', 6)).toBe(false);
	expect(serializeToProject(state).notes[0].code).toContain('; @config global 5');
});

it('uses source order across providers, refreshes transient values and routes writes only to the winner', () => {
	const { store, state, load } = setup();
	configDirectivePlugin.setup({ store });
	let external = 'remote';
	const write = vi.fn<NonNullable<EditorConfigProvider['write']>>((_block, _source, value) => {
		external = String(value);
		provider.refresh();
		return true;
	});
	const provider = store.registerConfigProvider('external', {
		diagnosticLabel: '@external',
		collect: ({ directives }) => ({
			entries: directives
				.filter(d => d.name === 'external')
				.map(d => ({ path: d.args[0], value: external, sourceLineIndex: d.sourceLineIndex })),
		}),
		write,
	});
	load(
		'note root\n; @config data.value local\n; @external data.value\nnoteEnd\nentry main\ngroup child\n; @external data.value\n; @config data.value child\ngroupEnd\nentryEnd'
	);
	expect(resolveConfigSource(state, '', 'data.value')).toMatchObject({
		providerId: 'external',
		value: 'remote',
		writable: true,
	});
	expect(resolveConfigSource(state, 'child', 'data.value')).toMatchObject({
		providerId: 'config-directive',
		value: 'child',
		writable: true,
	});
	const original = serializeToProject(state);
	const revision = state.projectChange.revision;
	const compilerRevision = state.compilerInputRevision;
	expect(store.setConfigValue('', 'data.value', 'changed')).toBe(true);
	expect(write).toHaveBeenCalledOnce();
	expect(resolveConfigValue(state, '', 'data.value')).toBe('changed');
	expect(resolveConfigValue(state, 'child', 'data.value')).toBe('child');
	expect(serializeToProject(state)).toEqual(original);
	expect(state.projectChange.revision).toBe(revision);
	expect(state.compilerInputRevision).toBe(compilerRevision);
	expect(store.setConfigValue('child', 'data.value', 'edited')).toBe(true);
	expect(write).toHaveBeenCalledOnce();
	expect(resolveConfigValue(state, 'child', 'data.value')).toBe('edited');
	provider.dispose();
	expect(resolveConfigSource(state, '', 'data.value')).toMatchObject({
		providerId: 'config-directive',
		value: 'local',
	});
});

it('reports provider-specific validation diagnostics and exposes read-only values', () => {
	const { store, state, load } = setup();
	const registration = store.registerConfigProvider('read-only', {
		diagnosticLabel: '@remote',
		collect: ({ directives }) => ({
			entries: directives
				.filter(d => d.name === 'remote')
				.map(d => ({ path: d.args[0], value: 'data', sourceLineIndex: d.sourceLineIndex })),
		}),
	});
	load('note remote\n; @remote data.bin\n; @remote missing\nnoteEnd');
	expect(resolveConfigSource(state, '', 'data.bin')).toMatchObject({ value: 'data', writable: false });
	expect(store.setConfigValue('', 'data.bin', 'other')).toBe(false);
	expect(state.codeErrors['runtime-directives'].map(error => error.message)).toEqual([
		"@remote: unknown config path 'missing'",
	]);
	registration.dispose();
	expect(state.codeErrors['runtime-directives']).toEqual([]);
});
