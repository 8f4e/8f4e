import { EventEmitter } from 'node:events';
import { compileProject } from '@8f4e/compiler';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initState, { applyCodeBlockSourceEdits, serializeToProject, setGridSize } from '~/index';

const disposers: Array<() => void> = [];
afterEach(() => {
	while (disposers.length) disposers.pop()!();
});

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	disposers.push(store.dispose);
	const state = store.getState();
	const load = (source: string) => events.dispatch('loadProject', { project: parseProjectSource(source) });
	const env = () =>
		state.project.rootLevel.blocks.find(block => block.name === 'env' && block.blockType === 'constants')!;
	return { store, state, events, load, env };
}

describe('auto-managed environment source', () => {
	it('normalizes a project without env once before publishing source and compiler inputs', () => {
		const { store, state, load, env } = setup();
		store.set('envConstantContributions.provider', { '': ['const PROVIDED 50'] });
		const onRootProject = vi.fn();
		const onProjectChange = vi.fn(() => serializeToProject(state));
		const onCompilerInput = vi.fn(() => serializeToProject(state));
		store.subscribe('project.rootLevel', onRootProject);
		store.subscribe('projectChange', onProjectChange);
		store.subscribe('compilerInputRevision', onCompilerInput);

		load(`8f4e/v1
entry main
group child
entry main
module demo
moduleEnd
entryEnd
groupEnd
entryEnd`);

		expect(onRootProject).toHaveBeenCalledOnce();
		expect(onProjectChange).toHaveBeenCalledOnce();
		expect(onCompilerInput).toHaveBeenCalledOnce();
		expect(state.projectChange).toEqual({ revision: 1, kind: 'replace' });
		expect(state.compilerInputRevision).toBe(1);
		const source = serializeToProject(state);
		expect(source.constants[0]).toMatchObject({ code: env().code, id: env().creationIndex });
		expect(env().code).toContain('const PROVIDED 50');
		expect(env().code).toContain('; Auto-generated environment constants');
		expect(env().code).toContain('; @pos 0 0');
		expect(onProjectChange.mock.results[0].value).toEqual(source);
		expect(onCompilerInput.mock.results[0].value).toEqual(source);
		const nested = state.project.rootLevel.blocks.find(block => block.childLevel)!.childLevel!.blocks[0];
		expect(nested.name).toBe('demo');
		expect(env().creationIndex).toBeGreaterThan(nested.creationIndex);
	});

	it('replaces the saved env with a read-only block at the origin and fresh generated content', () => {
		const { store, state, events, env } = setup();
		store.set('envConstantContributions.provider', { '': ['const PROVIDED 123'] });
		const project = parseProjectSource(`8f4e/v1
constants env
; @pos 12 -7
const OBSOLETE 1
constantsEnd
entry main
module demo
moduleEnd
entryEnd`);
		const previousCode = [...project.constants[0].code];
		const onCompilerInput = vi.fn();
		store.subscribe('compilerInputRevision', onCompilerInput);

		events.dispatch('loadProject', { project });

		expect(project.constants[0].code).toEqual(previousCode);
		const source = serializeToProject(state);
		expect(source.constants).toHaveLength(1);
		expect(source.constants[0]).toMatchObject({ id: env().creationIndex, code: env().code });
		expect(env()).toMatchObject({ gridX: 0, gridY: 0, readOnly: true });
		expect(env().creationIndex).toBeGreaterThan(getProjectModules(source)[0].id);
		expect(env().code).toContain('const PROVIDED 123');
		expect(env().code).not.toContain('const OBSOLETE 1');
		expect(getProjectModules(source)[0].code[0]).toBe('module demo');
		expect(onCompilerInput).toHaveBeenCalledOnce();
	});

	it('does not mistake other constants or module names for the environment block', () => {
		const { store, state, load, env } = setup();
		store.set('envConstantContributions.provider', { '': ['const PROVIDED 42'] });
		load(`8f4e/v1
constants environment
const KEEP 3
constantsEnd
entry main
module env
int keep 1
moduleEnd
entryEnd`);
		const source = serializeToProject(state);
		expect(source.constants).toHaveLength(2);
		expect(source.constants.find(block => block.code[0] === 'constants environment')?.code).toEqual([
			'constants environment',
			'const KEEP 3',
			'constantsEnd',
		]);
		expect(getProjectModules(source)[0].code).toEqual(['module env', 'int keep 1', 'moduleEnd']);
		expect(env().code).toContain('const PROVIDED 42');
	});

	it('keeps contributions in configured order and refreshes or removes them without changing position', () => {
		const { store, state, load, env } = setup();
		store.set('envConstantContributions', {
			first: { '': ['const FIRST 1'] },
			provider: { '': ['const PROVIDED 50'] },
			empty: { '': [] },
			second: { '': ['; second provider', 'const SECOND 2'] },
		});
		load('8f4e/v1\nconstants env\n; @pos 7 9\nconstantsEnd');
		expect(env().code.filter(line => line.startsWith('const '))).toEqual([
			'const FIRST 1',
			'const PROVIDED 50',
			'const SECOND 2',
		]);
		expect(env().code).toContain('; second provider');
		const original = env();
		store.set('envConstantContributions.provider', { '': ['const PROVIDED 77'] });
		expect(env()).toBe(original);
		expect(env().code).toContain('const PROVIDED 77');
		store.set('envConstantContributions', { provider: { '': ['const PROVIDED 77'] } });
		expect(env().code).not.toContain('const FIRST 1');
		expect(env().code).not.toContain('const SECOND 2');
		expect(env().code).toContain('; @pos 0 0');
		const revision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;
		store.set('envConstantContributions', { provider: { '': ['const PROVIDED 77'] } });
		expect(state.projectChange.revision).toBe(revision);
		expect(state.compilerInputRevision).toBe(compilerRevision);
	});

	it('preserves ordinary nested blocks on navigation and refreshes the hidden root environment', () => {
		const { store, state, events, load, env } = setup();
		setGridSize(state, events, TEST_GRID_SIZE);
		load(`8f4e/v1
constants env
; @pos 7 9
constantsEnd
entry main
group child
constants local
const KEEP 3
constantsEnd
entry main
module env
int keep 1
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const rootEnvironment = env();
		const group = state.project.rootLevel.blocks.find(block => block.childLevel)!;
		const authored = group.childLevel!.blocks;
		const previousCode = authored.map(block => [...block.code]);
		const revision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;
		const onLayoutChanged = vi.fn();
		events.on('codeBlockLayoutsChanged', onLayoutChanged);

		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(state.project.activeLevel).toBe(group.childLevel);
		expect(authored.map(block => block.code)).toEqual(previousCode);
		expect(state.projectChange.revision).toBe(revision);
		expect(state.compilerInputRevision).toBe(compilerRevision);
		onLayoutChanged.mockClear();

		store.set('envConstantContributions.provider', { '': ['const PROVIDED 77'] });
		expect(authored.map(block => block.code)).toEqual(previousCode);
		expect(rootEnvironment.code).toContain('const PROVIDED 77');
		expect(rootEnvironment.code).toContain('; @pos 0 0');
		expect(onLayoutChanged).toHaveBeenCalledWith({
			level: state.project.rootLevel,
			codeBlocks: [rootEnvironment],
		});
		expect(state.projectChange.revision).toBe(revision + 1);
		expect(state.compilerInputRevision).toBe(compilerRevision + 1);

		events.dispatch('goToRootProjectGroup');
		expect(authored.map(block => block.code)).toEqual(previousCode);
		expect(state.projectChange.revision).toBe(revision + 1);
		expect(state.compilerInputRevision).toBe(compilerRevision + 1);
	});

	it('materializes one isolated environment per contributed scope, including hidden nested groups', async () => {
		const { store, state, load, env } = setup();
		store.set('envConstantContributions.first', {
			'': ['const VALUE 1'],
			child: ['const VALUE 2'],
			'child/nested': ['const VALUE 3'],
			missing: ['const VALUE 99'],
		});
		store.set('envConstantContributions.second', { child: ['const EXTRA 20'] });
		expect(state.compilerInputRevision).toBe(0);
		load(`8f4e/v1
entry main
module root
use env
int value VALUE
moduleEnd
group child
entry main
module local
use env
int value VALUE
moduleEnd
group nested
entry main
module local
use env
int value VALUE
moduleEnd
entryEnd
groupEnd
entryEnd
groupEnd
group sibling
groupEnd
entryEnd`);
		const root = state.project.rootLevel;
		const child = root.blocks.find(block => block.name === 'child')!.childLevel!;
		const nested = child.blocks.find(block => block.name === 'nested')!.childLevel!;
		const sibling = root.blocks.find(block => block.name === 'sibling')!.childLevel!;
		const childEnv = child.blocks[0];
		const nestedEnv = nested.blocks[0];
		expect(env().code).toContain('const VALUE 1');
		expect(childEnv).toMatchObject({ name: 'env', readOnly: true, projectPath: 'child', gridX: 0, gridY: 0 });
		expect(nestedEnv).toMatchObject({ name: 'env', readOnly: true, projectPath: 'child/nested' });
		expect(childEnv.code.filter(line => line.startsWith('const '))).toEqual(['const VALUE 2', 'const EXTRA 20']);
		expect(nestedEnv.code.filter(line => line.startsWith('const '))).toEqual(['const VALUE 3']);
		expect(sibling.blocks).toEqual([]);
		const project = serializeToProject(state);
		expect(getProjectGroups(project)[0].constants[0].code).toEqual(childEnv.code);
		expect(getProjectGroups(getProjectGroups(project)[0])[0].constants[0].code).toEqual(nestedEnv.code);
		const compiled = await compileProject(project);
		for (const [moduleId, expected] of [
			['root', 1],
			['child/local', 2],
			['child/nested/local', 3],
		] as const) {
			const id = compiled.memoryPlan.modules[moduleId].memory.value.id;
			expect(compiled.memoryDefaultsByModuleId[moduleId][id].value).toBe(expected);
		}
	});

	it('creates, updates and removes group env blocks without changing unrelated scopes or publishing no-ops', () => {
		const { store, state, events, load, env } = setup();
		setGridSize(state, events, TEST_GRID_SIZE);
		load('8f4e/v1\nentry main\ngroup child\ngroupEnd\ngroup sibling\ngroupEnd\nentryEnd');
		const rootEnv = env();
		const group = state.project.rootLevel.blocks.find(block => block.name === 'child')!;
		const child = group.childLevel!;
		const sibling = state.project.rootLevel.blocks.find(block => block.name === 'sibling')!.childLevel!;
		const changes = vi.fn(() => serializeToProject(state));
		const inputs = vi.fn(() => serializeToProject(state));
		store.subscribe('projectChange', changes);
		store.subscribe('compilerInputRevision', inputs);
		store.set('envConstantContributions.test', { missing: ['const UNUSED 1'] });
		expect(changes).not.toHaveBeenCalled();
		expect(inputs).not.toHaveBeenCalled();

		store.set('envConstantContributions.test', { child: ['const VALUE 1'] });
		const childEnv = child.blocks[0];
		expect(childEnv).toMatchObject({ readOnly: true, name: 'env' });
		expect(sibling.blocks).toEqual([]);
		expect(env()).toBe(rootEnv);
		expect(changes).toHaveBeenCalledOnce();
		expect(inputs).toHaveBeenCalledOnce();
		store.set('envConstantContributions.test', { child: ['const VALUE 1'] });
		expect(changes).toHaveBeenCalledOnce();
		store.set('envConstantContributions.test', { child: ['const VALUE 2'] });
		expect(child.blocks[0]).toBe(childEnv);
		expect(childEnv.code).toContain('const VALUE 2');
		expect(changes).toHaveBeenCalledTimes(2);
		expect(inputs).toHaveBeenCalledTimes(2);

		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(state.project.activeLevel).toBe(child);
		store.set('project.activeLevel.selectedBlock', childEnv);
		const activeBlocksChanged = vi.fn();
		store.subscribe('project.activeLevel.blocks', activeBlocksChanged);
		store.set('envConstantContributions.test', {});
		expect(child.blocks).toEqual([]);
		expect(child.selectedBlock).toBeUndefined();
		expect(activeBlocksChanged).toHaveBeenCalledOnce();
		expect(changes).toHaveBeenCalledTimes(3);
		expect(inputs).toHaveBeenCalledTimes(3);
		expect(inputs.mock.results[2].value).toEqual(serializeToProject(state));
	});

	it('excludes group environments from history, retaining live identity for the same owning group', () => {
		const { store, state, load } = setup();
		load(`8f4e/v1
entry main
group child
entry main
module authored
moduleEnd
entryEnd
groupEnd
entryEnd`);
		const child = () => state.project.rootLevel.blocks.find(block => block.name === 'child')!.childLevel!;
		const authored = () => child().blocks.find(block => block.name === 'authored')!;
		store.set('envConstantContributions.test', { child: ['const VALUE 1'] });
		const environment = child().blocks[0];
		const original = store.projectTransactions.capture();
		expect(original.rootLevel.blocks[0].childLevel!.blocks.map(block => block.code[0])).not.toContain('constants env');
		store.projectTransactions.apply({
			updates: [{ codeBlock: authored(), code: ['module authored', 'push 1', 'moduleEnd'] }],
		});
		store.set('envConstantContributions.test', { child: ['const VALUE 2'] });
		const edited = store.projectTransactions.capture();
		store.projectTransactions.restore(original);
		expect(child().blocks[0]).toBe(environment);
		expect(environment.code).toContain('const VALUE 2');
		expect(authored().code).not.toContain('push 1');
		store.projectTransactions.restore(edited);
		expect(child().blocks[0]).toBe(environment);
		expect(environment.code).toContain('const VALUE 2');
		expect(authored().code).toContain('push 1');
	});

	it('ignores attempted generated-source edits without publishing a project change', () => {
		const { store, state, load, env } = setup();
		load('8f4e/v1\nconstants env\n; @pos 7 9\nconstantsEnd');
		const onChanged = vi.fn();
		store.subscribe('projectChange', onChanged);
		const revision = state.projectChange.revision;
		const compilerRevision = state.compilerInputRevision;

		applyCodeBlockSourceEdits(store, [
			{ codeBlock: env(), code: ['constants env', '; @pos 12 15', 'const USER 5', 'constantsEnd'] },
		]);

		expect(env().code).not.toContain('const USER 5');
		expect(env().code).toContain('; @pos 0 0');
		expect(env()).toMatchObject({ gridX: 0, gridY: 0, readOnly: true });
		expect(onChanged).not.toHaveBeenCalled();
		expect(state.projectChange.revision).toBe(revision);
		expect(state.compilerInputRevision).toBe(compilerRevision);
	});

	it('retains the read-only environment and its current contributions during snapshot restoration', () => {
		const { store, state, load, env } = setup();
		load('8f4e/v1\nconstants env\n; @pos 7 9\nconstantsEnd\nentry main\nmodule authored\nmoduleEnd\nentryEnd');
		const environment = env();
		const authored = () => state.project.rootLevel.blocks.find(block => block.name === 'authored')!;
		const original = store.projectTransactions.capture();
		store.projectTransactions.apply(
			{ updates: [{ codeBlock: authored(), code: ['module authored', 'push 1', 'moduleEnd'] }] },
			{ history: 'checkpoint' }
		);
		store.set('envConstantContributions.provider', { '': ['const PROVIDED 7'] });
		const edited = store.projectTransactions.capture();
		expect(edited.rootLevel.blocks.map(block => block.code[0])).not.toContain('constants env');
		store.projectTransactions.restore(original);
		expect(authored().code).toEqual(['module authored', 'moduleEnd']);
		expect(env()).toBe(environment);
		expect(env()).toMatchObject({ gridX: 0, gridY: 0, readOnly: true });
		expect(env().code).toContain('; @pos 0 0');
		expect(env().code).toContain('const PROVIDED 7');
		store.projectTransactions.restore(edited);
		expect(authored().code).toContain('push 1');
		expect(env()).toBe(environment);
		expect(env()).toMatchObject({ gridX: 0, gridY: 0, readOnly: true });
		expect(env().code).toContain('; @pos 0 0');
		expect(env().code).toContain('const PROVIDED 7');
	});
});
