import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { EditorLifecycleEvents } from '@8f4e/editor-state-types';
import { parseProjectSource } from '@8f4e/project-preparser';
import { expect, it, onTestFinished, vi } from 'vitest';
import initializeEditorState from '~/__tests__/helpers/configState';
import { createFifoEventDispatcher } from '~/__tests__/helpers/fifoEventDispatcher';
import { resolveConfigSource, resolveConfigValue, setGridSize } from '../index';

type Change = EditorLifecycleEvents['projectDirectivesChanged'];

function setup() {
	const events = createFifoEventDispatcher();
	const store = initializeEditorState(events, {
		callbacks: {},
		editorConfigSchemaContributions: {
			global: { root: 'global', schema: { type: 'integer' } },
			local: { root: 'local', scope: 'group', schema: { type: 'integer' } },
		},
	});
	onTestFinished(store.dispose);
	const state = store.getState();
	const load = (source: string) => store.projectTransactions.load(parseProjectSource(`8f4e/v1\n${source}`));
	const block = (name: string) => state.project.rootLevel.blocks.find(block => block.name === name)!;
	return { store, state, events, load, block };
}

it('reports misplaced @hide and restores folding when it follows the last connector', () => {
	const { store, state, events, load, block } = setup();
	load(`entry main
module source
; @hide
float level 1
moduleEnd
entryEnd`);
	const source = block('source');
	setGridSize(state, events, TEST_GRID_SIZE);

	expect(source.hideAfterSourceLineIndex).toBeUndefined();
	expect(source.displayModel.lines.map(line => line.text)).toEqual(source.code);
	expect(state.codeErrors['runtime-directives']).toEqual([
		{
			codeBlockId: source.creationIndex,
			projectPath: source.projectPath,
			lineNumber: 1,
			message: '@hide must follow all connector declarations',
		},
	]);

	store.projectTransactions.apply({
		updates: [
			{
				codeBlock: source,
				code: ['module source', 'float level 1', '; @hide', 'moduleEnd'],
			},
		],
	});

	expect(source.hideAfterSourceLineIndex).toBe(2);
	expect(source.displayModel.lines.map(line => line.text)).toEqual([
		'module source',
		'float level 1',
		'; @hide',
		'...',
	]);
	expect(state.codeErrors['runtime-directives']).toEqual([]);
});

it('notifies once with combined source, values and provenance before environment and compiler publication', () => {
	const { store, state, events, load, block } = setup();
	load('note settings\n; @config global 1\n; @config local 2\nnoteEnd');
	const settings = block('settings');
	const revision = state.compilerInputRevision;
	const order: string[] = [];
	const observe = vi.fn((change: Change) => {
		order.push('directives');
		expect(change).toEqual({ sourceChanged: true, configChanged: true });
		expect(settings.parsedDirectives.map(directive => directive.args)).toEqual([
			['global', '3'],
			['local', '4'],
			['local', 'SIZE'],
		]);
		expect(state.editorConfig).toEqual({ global: 3 });
		expect(resolveConfigValue(state, '', 'local')).toBe(4);
		expect(resolveConfigSource(state, '', 'global')).toMatchObject({ value: 3, codeBlockId: settings.creationIndex });
		expect(resolveConfigSource(state, '', 'local')).toMatchObject({ value: 4, codeBlockId: settings.creationIndex });
		expect(state.compilerInputRevision).toBe(revision);
		store.set('envConstantContributions.test', { '': ['const SIZE 4'] });
	});
	events.on('projectDirectivesChanged', observe);
	store.subscribe('compilerInputRevision', () => {
		order.push('compiler');
		expect(block('env').code).toContain('const SIZE 4');
	});
	store.subscribe('projectChange', () => order.push('project'));
	store.projectTransactions.apply({
		updates: [
			{
				codeBlock: settings,
				code: ['note settings', '; @config global 3', '; @config local 4', '; @size local SIZE', 'noteEnd'],
			},
		],
	});
	expect(observe).toHaveBeenCalledOnce();
	expect(order).toEqual(['directives', 'compiler', 'project']);
});

it('notifies source-only edits, replacement, restoration and in-place long arguments but not generated source alone', () => {
	const { store, state, events, load, block } = setup();
	const source = `note settings\n; @future ${'a'.repeat(100)}\nnoteEnd`;
	load(source);
	const snapshot = store.projectTransactions.capture();
	const observe = vi.fn<(change: Change) => void>();
	events.on('projectDirectivesChanged', observe);
	store.projectTransactions.apply({ updates: [{ codeBlock: block('settings'), code: [...block('settings').code] }] });
	expect(observe).not.toHaveBeenCalled();
	store.projectTransactions.apply({
		updates: [
			{ codeBlock: block('settings'), code: [...block('settings').code.slice(0, -1), '; @hex local', 'noteEnd'] },
		],
	});
	store.projectTransactions.restore(snapshot);
	load(source);
	const settings = block('settings');
	const revision = state.compilerInputRevision;
	expect(
		store.projectTransactions.setDirectiveArguments([
			{ codeBlock: settings, directive: settings.parsedDirectives[0], argumentIndex: 0, value: 'b'.repeat(100) },
		])
	).toBe(true);
	expect(state.compilerInputRevision).toBe(revision);
	expect(settings.parsedDirectives[0].args[0]).toBe('b'.repeat(100));
	store.set('envConstantContributions.test', { '': ['const GENERATED 7'] });
	expect(observe.mock.calls).toEqual(Array.from({ length: 4 }, () => [{ sourceChanged: true, configChanged: false }]));
});

it('notifies independent schema/provider changes and equal-value provenance changes without a project edit', () => {
	const { store, state, events, load } = setup();
	load('note settings\n; @config global 2\n; @remote global\n; @config late 10\nnoteEnd');
	const revision = state.projectChange.revision;
	const observe = vi.fn((change: Change) => {
		expect(change).toEqual({ sourceChanged: false, configChanged: true });
		return {
			global: resolveConfigSource(state, '', 'global')?.providerId,
			late: resolveConfigValue(state, '', 'late'),
		};
	});
	events.on('projectDirectivesChanged', observe);
	const unregister = store.registerConfigSchemas({ late: { root: 'late', schema: { type: 'integer' } } });
	const provider = store.registerConfigProvider('remote', {
		diagnosticLabel: '@remote',
		collect: ({ directives }) => ({
			entries: directives
				.filter(directive => directive.name === 'remote')
				.map(directive => ({
					path: directive.args[0],
					value: '2',
					sourceLineIndex: directive.sourceLineIndex,
				})),
		}),
	});
	provider.refresh();
	provider.dispose();
	unregister();
	expect(state.projectChange.revision).toBe(revision);
	expect(observe.mock.results.map(result => result.value)).toEqual([
		{ global: 'config-directive', late: 10 },
		{ global: 'remote', late: 10 },
		{ global: 'config-directive', late: 10 },
		{ global: 'config-directive', late: undefined },
	]);
});

it('does not refresh the active layout solely because configuration is resolved', () => {
	const { store, state, events, load, block } = setup();
	setGridSize(state, events, { vGrid: 6, hGrid: 12 });
	load('note settings\n; @remote global\nnoteEnd\nnote other\nnoteEnd');
	const layoutsChanged = vi.fn();
	events.on('codeBlockLayoutsChanged', layoutsChanged);
	let value = '1';
	const provider = store.registerConfigProvider('remote', {
		diagnosticLabel: '@remote',
		collect: ({ directives }) => ({
			entries: directives
				.filter(directive => directive.name === 'remote')
				.map(directive => ({
					path: directive.args[0],
					value,
					sourceLineIndex: directive.sourceLineIndex,
				})),
		}),
	});
	expect(resolveConfigValue(state, '', 'global')).toBe(1);
	provider.refresh();
	value = '2';
	provider.refresh();
	expect(resolveConfigValue(state, '', 'global')).toBe(2);
	expect(layoutsChanged).not.toHaveBeenCalled();
	store.subscribe('projectChange', provider.refresh);
	const other = block('other');
	store.projectTransactions.apply({ updates: [{ codeBlock: other, code: ['note other', '; comment', 'noteEnd'] }] });
	expect(layoutsChanged).toHaveBeenCalledExactlyOnceWith({ level: state.project.activeLevel, codeBlocks: [other] });
	store.unsubscribe('projectChange', provider.refresh);
	layoutsChanged.mockClear();
	provider.dispose();
	expect(resolveConfigValue(state, '', 'global')).toBeUndefined();
	expect(layoutsChanged).not.toHaveBeenCalled();
});

it('settles synchronous subscriber schema registration before notification and a subsequent provider refresh before project completion', () => {
	const { store, state, events, load, block } = setup();
	load('note settings\n; @config global 1\n; @config late 7\n; @remote local\nnoteEnd');
	let remote = '2';
	const provider = store.registerConfigProvider('remote', {
		diagnosticLabel: '@remote',
		collect: ({ directives }) => ({
			entries: directives
				.filter(directive => directive.name === 'remote')
				.map(directive => ({
					path: directive.args[0],
					value: remote,
					sourceLineIndex: directive.sourceLineIndex,
				})),
		}),
	});
	const registerLateSchema = () => {
		store.unsubscribe('editorConfig.global', registerLateSchema);
		store.registerConfigSchemas({ late: { root: 'late', schema: { type: 'integer' } } });
	};
	store.subscribe('editorConfig.global', registerLateSchema);
	const observe = vi.fn((change: Change) => {
		const snapshot = {
			...change,
			late: resolveConfigValue(state, '', 'late'),
			local: resolveConfigValue(state, '', 'local'),
		};
		if (change.sourceChanged) {
			remote = '3';
			provider.refresh();
		}
		store.set('envConstantContributions.test', { '': [`const SIZE ${snapshot.local}`] });
		return snapshot;
	});
	events.on('projectDirectivesChanged', observe);
	const complete = vi.fn(() => expect(block('env').code).toContain('const SIZE 3'));
	store.subscribe('projectChange', complete);
	const settings = block('settings');
	store.projectTransactions.apply({
		updates: [{ codeBlock: settings, code: settings.code.map(line => line.replace('global 1', 'global 9')) }],
	});
	expect(observe.mock.results.map(result => result.value)).toEqual([
		{ sourceChanged: true, configChanged: true, late: 7, local: 2 },
		{ sourceChanged: false, configChanged: true, late: 7, local: 3 },
	]);
	expect(complete).toHaveBeenCalledOnce();
});
