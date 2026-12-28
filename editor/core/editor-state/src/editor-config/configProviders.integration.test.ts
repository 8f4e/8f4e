import type { EditorConfigProvider } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createFifoEventDispatcher } from '~/__tests__/helpers/fifoEventDispatcher';
import { serializeToProject } from '../index';
import initializeEditorState, { type EditorStateStore } from '../initializeEditorState';
import { resolveConfigSource } from './resolveConfigSource';
import { resolveConfigValue } from './resolveConfigValue';

function setup() {
	const events = createFifoEventDispatcher();
	const store = initializeEditorState(events, { callbacks: {} });
	onTestFinished(store.dispose);
	store.registerConfigSchemas({
		data: { root: 'data', scope: 'group', schema: { type: 'object', additionalProperties: { type: 'string' } } },
		global: { root: 'global', schema: { type: 'integer' } },
	});
	const state = store.getState();
	const load = (code: string) => store.projectTransactions.load(parseProjectSource(`8f4e/v1\n${code}`));
	return { store, state, load, events };
}

/** A fixture with deliberately different argument order from the authored config plugin. */
function registerLocalProvider(store: EditorStateStore) {
	return store.registerConfigProvider('local', {
		diagnosticLabel: '@local',
		collect: ({ directives }) => ({
			entries: directives
				.filter(record => record.name === 'local')
				.map(record => ({
					path: record.args[1],
					value: record.args[0],
					sourceLineIndex: record.sourceLineIndex,
				})),
		}),
		write: (block, source, value) =>
			store.projectTransactions.setDirectiveArguments([
				{
					codeBlock: block,
					directive: block.parsedDirectives.find(record => record.sourceLineIndex === source.sourceLineIndex)!,
					argumentIndex: 0,
					value: String(value),
				},
			]),
	});
}

it('resolves contributed values only while their provider is registered', () => {
	const { store, state, load } = setup();
	load('note authored\n; @local first data.value\n; @local 2 global\nnoteEnd');
	const authored = serializeToProject(state);
	const projectRevision = state.projectChange.revision;
	const compilerRevision = state.compilerInputRevision;
	expect(resolveConfigValue(state, '', 'data.value')).toBeUndefined();
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	const registration = registerLocalProvider(store);
	expect(resolveConfigSource(state, '', 'data.value')).toMatchObject({
		providerId: 'local',
		writable: true,
		value: 'first',
	});
	expect(state.editorConfig.global).toBe(2);
	expect(serializeToProject(state)).toEqual(authored);
	expect(state.projectChange.revision).toBe(projectRevision);
	expect(state.compilerInputRevision).toBe(compilerRevision);
	expect(store.setConfigValue('', 'global', 5)).toBe(true);
	expect(state.editorConfig.global).toBe(5);
	expect(serializeToProject(state).notes[0].code).toContain('; @local 5 global');
	registration.dispose();
	expect(resolveConfigValue(state, '', 'data.value')).toBeUndefined();
	expect(store.setConfigValue('', 'global', 6)).toBe(false);
	expect(serializeToProject(state).notes[0].code).toContain('; @local 5 global');
});

it('uses source order across providers, refreshes transient values and routes writes only to the winner', () => {
	const { store, state, load } = setup();
	registerLocalProvider(store);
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
		'note root\n; @local local data.value\n; @external data.value\nnoteEnd\nentry main\ngroup child\n; @external data.value\n; @local child data.value\ngroupEnd\nentryEnd'
	);
	expect(resolveConfigSource(state, '', 'data.value')).toMatchObject({
		providerId: 'external',
		value: 'remote',
		writable: true,
	});
	expect(resolveConfigSource(state, 'child', 'data.value')).toMatchObject({
		providerId: 'local',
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
		providerId: 'local',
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

it('retains native values by reference, publishes replacements and leaves serialized source unchanged', () => {
	const { store, state, load } = setup();
	store.registerConfigSchemas({ binary: { root: 'binary', schema: { type: 'binary' } } });
	let bytes = Uint8Array.of(10, 20, 30);
	const provider = store.registerConfigProvider('binary-provider', {
		diagnosticLabel: '@binary',
		collect: ({ directives }) => ({
			entries: directives
				.filter(d => d.name === 'binary')
				.map(d => ({ path: d.args[0], value: bytes, sourceLineIndex: d.sourceLineIndex })),
		}),
		write: (_block, _source, value) => {
			bytes = value as Uint8Array;
			provider.refresh();
			return true;
		},
	});
	load('note native\n; @binary binary\nnoteEnd');
	const original = serializeToProject(state);
	const revision = state.compilerInputRevision;
	const projectRevision = state.projectChange.revision;
	expect(resolveConfigValue(state, '', 'binary')).toBe(bytes);
	expect(resolveConfigSource(state, '', 'binary')?.value).toBe(bytes);
	expect(resolveConfigValue(state, '', 'binary.0')).toBeUndefined();
	const changed = vi.fn();
	store.subscribe('editorConfigSources', changed);
	provider.refresh();
	expect(changed).not.toHaveBeenCalled();
	const replacement = bytes.slice();
	expect(store.setConfigValue('', 'binary', replacement)).toBe(true);
	expect(changed).toHaveBeenCalledOnce();
	expect(resolveConfigValue(state, '', 'binary')).toBe(replacement);
	expect(resolveConfigSource(state, '', 'binary')?.value).toBe(replacement);
	expect(store.setConfigValue('', 'binary', replacement)).toBe(false);
	expect(serializeToProject(state)).toEqual(original);
	expect(state.compilerInputRevision).toBe(revision);
	expect(state.projectChange.revision).toBe(projectRevision);
	store.unsubscribe('editorConfigSources', changed);
	provider.dispose();
});

it('preserves pending binary provenance and source precedence until the provider supplies bytes', () => {
	const { store, state, load, events } = setup();
	store.registerConfigSchemas({
		assets: { root: 'assets', scope: 'group', schema: { type: 'object', additionalProperties: { type: 'binary' } } },
	});
	registerLocalProvider(store);
	let bytes: Uint8Array | undefined;
	const provider = store.registerConfigProvider('external', {
		diagnosticLabel: '@external',
		collect: ({ directives }) => ({
			entries: directives
				.filter(record => record.name === 'external')
				.map(record => ({
					path: record.args[0],
					sourceLineIndex: record.sourceLineIndex,
					...(bytes ? { value: bytes } : { pending: true as const }),
				})),
		}),
	});
	load(`note root
; @local AQ== assets.kick
; @external assets.kick
noteEnd
entry main
group child
; @external assets.kick
; @local Ag== assets.kick
groupEnd
entryEnd`);
	expect(resolveConfigSource(state, '', 'assets.kick')).toMatchObject({
		providerId: 'external',
		pending: true,
		writable: false,
		sourceLineIndex: 2,
	});
	expect(resolveConfigValue(state, '', 'assets.kick')).toBeUndefined();
	expect(resolveConfigValue(state, 'child', 'assets.kick')).toEqual(Uint8Array.of(2));
	expect(state.codeErrors['runtime-directives']).toEqual([]);
	const changed = vi.fn();
	events.on('projectDirectivesChanged', changed);
	provider.refresh();
	expect(changed).not.toHaveBeenCalled();
	bytes = new Uint8Array(0);
	provider.refresh();
	expect(changed).toHaveBeenCalledWith({ configChanged: true, sourceChanged: false });
	expect(resolveConfigValue(state, '', 'assets.kick')).toBe(bytes);
	expect(resolveConfigSource(state, '', 'assets.kick')?.pending).toBeUndefined();
	provider.dispose();
	expect(resolveConfigValue(state, '', 'assets.kick')).toEqual(Uint8Array.of(1));
});

it('accepts pending binary alternatives but rejects unknown or nonbinary config paths', () => {
	const { store, state, load } = setup();
	store.registerConfigSchemas({
		asset: { root: 'asset', schema: { anyOf: [{ type: 'number' }, { type: 'binary' }] } },
	});
	store.registerConfigProvider('external', {
		diagnosticLabel: '@external',
		collect: ({ directives }) => ({
			entries: directives.map(record => ({
				path: record.args[0],
				sourceLineIndex: record.sourceLineIndex,
				pending: true,
			})),
		}),
	});
	load('note files\n; @external asset\n; @external global\n; @external missing\nnoteEnd');
	expect(state.editorConfig).toEqual({});
	expect(resolveConfigSource(state, '', 'asset')?.pending).toBe(true);
	expect(resolveConfigSource(state, '', 'global')).toBeUndefined();
	expect(state.codeErrors['runtime-directives'].map(error => error.message)).toEqual([
		'@external global: invalid binary value',
		"@external: unknown config path 'missing'",
	]);
});

it('decodes shared authored binary strings once and retains their identity across config resolutions', () => {
	const { store, state, load } = setup();
	store.registerConfigSchemas({
		assets: { root: 'assets', schema: { type: 'object', additionalProperties: { type: 'binary' } } },
	});
	const provider = registerLocalProvider(store);
	const decode = vi.spyOn(globalThis, 'atob');
	onTestFinished(() => decode.mockRestore());
	load('note authored\n; @local AQID assets.kick\n; @local AQID assets.snare\nnoteEnd');
	const first = resolveConfigValue(state, '', 'assets.kick');
	expect(first).toEqual(Uint8Array.of(1, 2, 3));
	expect(resolveConfigValue(state, '', 'assets.snare')).toBe(first);
	expect(resolveConfigSource(state, '', 'assets.kick')?.value).toBe(first);
	expect(resolveConfigValue(state, 'child', 'assets.kick')).toBe(first);
	expect(resolveConfigValue(state, '', 'assets')).toBeUndefined();
	expect(decode).toHaveBeenCalledOnce();
	const changes = vi.fn();
	store.subscribe('editorConfigSources', changes);
	provider.refresh();
	const block = state.project.rootLevel.blocks.find(block => block.name === 'authored')!;
	const code = [...block.code];
	store.projectTransactions.apply({
		updates: [{ codeBlock: block, code: [...code.slice(0, -1), '; comment', 'noteEnd'] }],
	});
	expect(decode).toHaveBeenCalledOnce();
	expect(changes).not.toHaveBeenCalled();
	expect(resolveConfigValue(state, '', 'assets.kick')).toBe(first);
	store.projectTransactions.apply({ updates: [{ codeBlock: block, code: ['note authored', 'noteEnd'] }] });
	store.projectTransactions.apply({ updates: [{ codeBlock: block, code }] });
	expect(decode).toHaveBeenCalledTimes(2);
	expect(resolveConfigValue(state, '', 'assets.kick')).not.toBe(first);
	store.unsubscribe('editorConfigSources', changes);
	provider.dispose();
});
