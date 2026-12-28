import { EventEmitter } from 'node:events';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { EMPTY_DEFAULT_PROJECT, resolveConfigValue, serializeToProject, setGridSize } from '~/index';

const disposers: Array<() => void> = [];
afterEach(() => {
	while (disposers.length) disposers.pop()!();
});

function setup(source: string, { grid = false } = {}) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, {
		callbacks: {},
		editorConfigSchemaContributions: { test: { root: 'test', schema: { type: 'integer' } } },
	});
	const state = store.getState();
	disposers.push(store.dispose);
	if (grid) setGridSize(state, events, { vGrid: 6, hGrid: 12 });
	const load = () => events.dispatch('loadProject', { project: parseProjectSource(source) });
	const block = (name: string) => state.project.rootLevel.blocks.find(candidate => candidate.name === name)!;
	const projectChanged = vi.fn(() => serializeToProject(state));
	const compilerChanged = vi.fn(() => serializeToProject(state));
	store.subscribe('projectChange', projectChanged);
	store.subscribe('compilerInputRevision', compilerChanged);
	return { store, state, events, load, block, projectChanged, compilerChanged };
}

describe('project source transactions', () => {
	it('shares owned source across history and serialization while isolating caller-owned source', () => {
		const { store, state, block } = setup('8f4e/v1');
		const source = ['module voice', 'int value 1', 'moduleEnd'];
		const entries = ['main', 'empty'];
		store.projectTransactions.load({
			...EMPTY_DEFAULT_PROJECT,
			entries: ['main'],
			execution: [
				{
					...EMPTY_DEFAULT_PROJECT,
					type: 'group',
					id: 1,
					entry: 'main',
					name: 'section',
					code: ['group section', 'groupEnd'],
					entryExposures: [],
					exposures: [],
					entries,
					execution: [{ type: 'module', id: 2, entry: 'main', code: source }],
				},
			],
		});

		const groupLevel = () => block('section').childLevel!;
		const voice = () => groupLevel().blocks.find(block => block.name === 'voice')!;
		const before = store.projectTransactions.capture();
		const beforeGroup = before.rootLevel.blocks[0].childLevel!;
		const savedGroup = getProjectGroups(serializeToProject(state))[0];
		const originalCode = voice().code;
		expect(block('env').readOnly).toBe(true);
		expect(before.rootLevel.blocks).toHaveLength(1);
		expect(beforeGroup.blocks[0].code).toBe(originalCode);
		expect(getProjectModules(savedGroup)[0].code).toBe(originalCode);
		expect(beforeGroup.entries).toBe(groupLevel().entries);
		expect(savedGroup.entries).toBe(groupLevel().entries);

		source[1] = 'int value 99';
		entries.push('outside');
		expect(originalCode[1]).toBe('int value 1');
		expect(savedGroup.entries).toEqual(['main', 'empty']);

		const revision = state.compilerInputRevision;
		expect(
			store.projectTransactions.apply({ updates: [{ codeBlock: voice(), code: [...originalCode] }] }).changed
		).toBe(false);
		const editedSource = originalCode.with(1, 'int value 2');
		store.projectTransactions.apply({ updates: [{ codeBlock: voice(), code: editedSource, entry: 'later' }] });
		expect(state.compilerInputRevision).toBe(revision + 1);
		const editedCode = voice().code;
		const after = store.projectTransactions.capture();
		editedSource[1] = 'int value 100';
		expect(editedCode[1]).toBe('int value 2');
		expect(originalCode[1]).toBe('int value 1');
		expect(groupLevel().entries).toEqual(['main', 'empty', 'later']);
		expect(beforeGroup.entries).toEqual(['main', 'empty']);

		store.projectTransactions.restore(before);
		expect(voice().code).toBe(originalCode);
		expect(voice().entry).toBe('main');
		expect(groupLevel().entries).toBe(beforeGroup.entries);
		store.projectTransactions.restore(after);
		expect(voice().code).toBe(editedCode);
		expect(voice().entry).toBe('later');
		expect(groupLevel().entries).toEqual(['main', 'empty', 'later']);
	});

	it('resolves group-scoped config independently while keeping ordinary config global', () => {
		const test = setup(`8f4e/v1
note settings
; @config local.value 1
; @config test 10
noteEnd
entry main
group left
; @config local.value 2
note override
; @config local.value 3
; @config test 20
noteEnd
groupEnd
group right
; @config local.value 4
groupEnd
entryEnd`);
		const { state, store } = test;
		const unregister = store.registerConfigSchemas({
			local: { root: 'local', scope: 'group', schema: { type: 'object', properties: { value: { type: 'integer' } } } },
		});
		test.load();
		expect(state.editorConfig).toEqual({ test: 20 });
		expect(resolveConfigValue(state, '', 'local.value')).toBe(1);
		expect(resolveConfigValue(state, 'left', 'local.value')).toBe(3);
		expect(resolveConfigValue(state, 'right', 'local.value')).toBe(4);
		expect(resolveConfigValue(state, 'left', 'test')).toBe(20);
		expect(resolveConfigValue(state, 'left', 'local')).toBeUndefined();
		expect(resolveConfigValue(state, 'left/child', 'local.value')).toBeUndefined();
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		unregister();
		expect(state.editorConfigSources.byGroupPath).toEqual({});
	});

	it.each(['loadProject', 'transaction'] as const)(
		'announces replacement through %s before publishing the replacement tree or derived state',
		entryPoint => {
			const { store, state, events, load, block } = setup('8f4e/v1\nnote settings\n; @config test 10\nnoteEnd');
			store.subscribe('editorConfig.test', () => {
				store.set('envConstantContributions.test', { '': [`const TEST ${state.editorConfig.test}`] });
			});
			load();
			const previousRoot = state.project.rootLevel;
			const previousId = state.project.id;
			const previousProjectChange = state.projectChange;
			const previousCompilerRevision = state.compilerInputRevision;
			const order: string[] = [];
			const willReplace = vi.fn(() => {
				order.push('willReplace');
				expect(state.project.rootLevel).toBe(previousRoot);
				expect(state.project.id).toBe(previousId);
				expect(state.editorConfig.test).toBe(10);
				expect(block('env').code).toContain('const TEST 10');
				expect(state.compilerInputRevision).toBe(previousCompilerRevision);
				expect(state.projectChange).toBe(previousProjectChange);
			});
			events.on('projectWillReplace', willReplace);
			store.subscribe('project.rootLevel', () => {
				expect(state.project.id).not.toBe(previousId);
				order.push('rootLevel');
			});
			store.subscribe('editorConfig.test', () => order.push('config'));
			store.subscribe('compilerInputRevision', () => order.push('compilerRevision'));
			store.subscribe('projectChange', () => {
				order.push('projectChange');
				expect(state.project.rootLevel).not.toBe(previousRoot);
				expect(block('settings').code).toContain('; @config test 20');
				expect(state.editorConfig.test).toBe(20);
				expect(block('env').code).toContain('const TEST 20');
				expect(state.compilerInputRevision).toBe(previousCompilerRevision + 1);
				expect(state.projectChange).toEqual({ revision: previousProjectChange.revision + 1, kind: 'replace' });
			});

			const project = parseProjectSource('8f4e/v1\nnote settings\n; @config test 20\nnoteEnd');
			if (entryPoint === 'loadProject') events.dispatch('loadProject', { project });
			else store.projectTransactions.load(project);

			expect(willReplace).toHaveBeenCalledOnce();
			expect(order).toEqual(['willReplace', 'rootLevel', 'config', 'compilerRevision', 'projectChange']);
		}
	);

	it('settles synchronous environment cleanup with the replacement instead of publishing the outgoing project', () => {
		const { store, state, events, load, block, projectChanged, compilerChanged } = setup(
			'8f4e/v1\nnote outgoing\nnoteEnd'
		);
		store.set('envConstantContributions', {
			outgoing: { '': ['const OUTGOING 10'] },
			retained: { '': ['const RETAINED 20'] },
		});
		load();
		const previousRoot = state.project.rootLevel;
		const previousEnvironment = block('env');
		const previousProjectChange = state.projectChange;
		const previousCompilerRevision = state.compilerInputRevision;
		projectChanged.mockClear();
		compilerChanged.mockClear();

		const willReplace = vi.fn(() => {
			expect(state.project.rootLevel).toBe(previousRoot);
			expect(block('env')).toBe(previousEnvironment);
			expect(previousEnvironment.code).toContain('const OUTGOING 10');
			store.set('envConstantContributions.outgoing', { '': [] });
			expect(state.projectChange).toBe(previousProjectChange);
			expect(state.compilerInputRevision).toBe(previousCompilerRevision);
			expect(previousEnvironment.code).toContain('const OUTGOING 10');
		});
		events.on('projectWillReplace', willReplace);
		events.dispatch('loadProject', { project: parseProjectSource('8f4e/v1\nnote incoming\nnoteEnd') });

		expect(willReplace).toHaveBeenCalledOnce();
		expect(state.project.rootLevel).not.toBe(previousRoot);
		expect(block('incoming')).toBeDefined();
		expect(block('env').code).not.toContain('const OUTGOING 10');
		expect(block('env').code).toContain('const RETAINED 20');
		expect(state.projectChange).toEqual({ revision: previousProjectChange.revision + 1, kind: 'replace' });
		expect(state.compilerInputRevision).toBe(previousCompilerRevision + 1);
		expect(projectChanged).toHaveBeenCalledOnce();
		expect(compilerChanged).toHaveBeenCalledOnce();
		expect(projectChanged.mock.results[0].value).toEqual(serializeToProject(state));
		expect(compilerChanged.mock.results[0].value).toEqual(serializeToProject(state));
	});

	it('announces every explicit replacement but not edits or history restoration', () => {
		const source = '8f4e/v1\nnote settings\n; @config test 10\nnoteEnd';
		const { store, state, events, load, block } = setup(source);
		const willReplace = vi.fn();
		events.on('projectWillReplace', willReplace);
		load();
		expect(willReplace).toHaveBeenCalledTimes(1);
		const firstId = state.project.id;
		load();
		expect(willReplace).toHaveBeenCalledTimes(2);
		expect(state.project.id).not.toBe(firstId);
		store.projectTransactions.load(parseProjectSource(source));
		expect(willReplace).toHaveBeenCalledTimes(3);
		const id = state.project.id;

		const original = store.projectTransactions.capture();
		store.projectTransactions.apply(
			{ updates: [{ codeBlock: block('settings'), code: ['note settings', '; @config test 20', 'noteEnd'] }] },
			{ history: 'checkpoint' }
		);
		const edited = store.projectTransactions.capture();
		expect(state.project.id).toBe(id);
		store.projectTransactions.restore(original);
		expect(state.project.id).toBe(id);
		store.projectTransactions.restore(edited);
		expect(state.project.id).toBe(id);
		expect(willReplace).toHaveBeenCalledTimes(3);
	});

	it('settles synchronous generated source with an authored config edit before publishing either revision, without a grid', () => {
		const test = setup(`8f4e/v1
note settings
; @config test 10
noteEnd`);
		const { store, state, events, block, projectChanged, compilerChanged } = test;
		// A runtime config subscriber contributes source synchronously, just like the audio/worker plugins.
		store.subscribe('editorConfig.test', () => {
			store.set('envConstantContributions.test', { '': [`const TEST ${state.editorConfig.test}`] });
		});
		test.load();
		expect(compilerChanged).toHaveBeenCalledOnce();
		expect(projectChanged).toHaveBeenCalledOnce();
		expect(block('env').code).toContain('const TEST 10');
		compilerChanged.mockClear();
		projectChanged.mockClear();
		const settings = block('settings');
		const environment = block('env');
		const previousProjectRevision = state.projectChange.revision;
		const previousCompilerRevision = state.compilerInputRevision;
		const result = store.projectTransactions.apply({
			updates: [{ codeBlock: settings, code: ['note settings', '; @config test 20', 'noteEnd'] }],
		});
		expect(result.changed).toBe(true);
		expect(block('settings')).toBe(settings);
		expect(block('env')).toBe(environment);
		expect(state.gridSizeReady).toBe(false);
		expect(settings.width).toBe(0);
		expect(environment.code).toContain('const TEST 20');
		expect(state.editorConfig.test).toBe(20);
		expect(state.projectChange.revision).toBe(previousProjectRevision + 1);
		expect(state.compilerInputRevision).toBe(previousCompilerRevision + 1);
		expect(compilerChanged).toHaveBeenCalledOnce();
		expect(projectChanged).toHaveBeenCalledOnce();
		expect(compilerChanged.mock.results[0].value).toEqual(serializeToProject(state));
		expect(projectChanged.mock.results[0].value).toEqual(serializeToProject(state));
		setGridSize(state, events, { vGrid: 6, hGrid: 12 });
		expect(settings.width).toBeGreaterThan(0);
		expect(compilerChanged).toHaveBeenCalledOnce();
		expect(projectChanged).toHaveBeenCalledOnce();
	});

	it('does not publish an attempted read-only edit or an update with an identical final intent', () => {
		const test = setup('8f4e/v1\nnote sample\n; @hide\nnoteEnd', { grid: true });
		const { store, state, block, projectChanged, compilerChanged } = test;
		test.load();
		const sample = block('sample');
		const env = block('env');
		const previousCode = sample.code;
		const previousDirectives = sample.parsedDirectives;
		const previousHideAfterSourceLineIndex = sample.hideAfterSourceLineIndex;
		const previousEnv = env.code;
		const initialRevision = state.projectChange.revision;
		const initialCompilerRevision = state.compilerInputRevision;
		compilerChanged.mockClear();
		projectChanged.mockClear();
		expect(
			store.projectTransactions.apply({
				updates: [{ codeBlock: env, code: ['constants env', 'const USER 123', 'constantsEnd'] }],
			}).changed
		).toBe(false);
		expect(
			store.projectTransactions.apply({
				updates: [
					{ codeBlock: sample, code: ['note sample', '; @hide', 'changed', 'noteEnd'] },
					{ codeBlock: sample, code: [...previousCode] },
				],
			}).changed
		).toBe(false);
		expect(sample.code).toBe(previousCode);
		expect(sample.parsedDirectives).toBe(previousDirectives);
		expect(sample.hideAfterSourceLineIndex).toBe(previousHideAfterSourceLineIndex);
		expect(env.code).toBe(previousEnv);
		expect(compilerChanged).not.toHaveBeenCalled();
		expect(projectChanged).not.toHaveBeenCalled();
		expect(state.projectChange.revision).toBe(initialRevision);
		expect(state.compilerInputRevision).toBe(initialCompilerRevision);
	});

	it('applies insertion, deletion and malformed source changes as one operation, retaining live block identity', () => {
		const test = setup('8f4e/v1\nnote keep\nold\nnoteEnd\nnote remove\nnoteEnd', { grid: true });
		const { store, state, block, projectChanged, compilerChanged } = test;
		test.load();
		const keep = block('keep');
		const remove = block('remove');
		const root = state.project.rootLevel;
		const blocks = root.blocks;
		store.set('project.activeLevel.selectedBlock', keep);
		projectChanged.mockClear();
		compilerChanged.mockClear();
		const incompleteSource = ['module invalid', 'unrecognizedInstruction 1'];
		const result = store.projectTransactions.apply({
			updates: [{ codeBlock: keep, code: incompleteSource }],
			inserts: [{ targetLevel: root, source: { code: ['note inserted', '; @pos 8 9', 'noteEnd'] } }],
			deletes: [remove],
		});
		expect(result.changed).toBe(true);
		expect(root.blocks).toBe(blocks);
		expect(blocks).toContain(keep);
		expect(blocks).not.toContain(remove);
		expect(keep.code).toEqual(incompleteSource);
		expect(state.project.activeLevel.selectedBlock).toBe(keep);
		expect(result.insertedBlocks).toHaveLength(1);
		expect(result.insertedBlocks[0]).toMatchObject({ name: 'inserted', gridX: 8, gridY: 9, x: 48, y: 108 });
		expect(blocks).toContain(result.insertedBlocks[0]);
		expect(projectChanged).toHaveBeenCalledOnce();
		expect(compilerChanged).toHaveBeenCalledOnce();
	});

	it('retains ownership of unchanged descendants when editing multiple project levels', () => {
		const test = setup(
			'8f4e/v1\nnote remove\nnoteEnd\nentry main\ngroup child\nnote keep\nnoteEnd\ngroupEnd\nentryEnd'
		);
		const { store, state, block } = test;
		test.load();
		const root = state.project.rootLevel;
		const group = block('child');
		const child = group.childLevel!;
		const existing = child.blocks[0];
		const {
			insertedBlocks: [rootInsert, childInsert],
		} = store.projectTransactions.apply({
			deletes: [block('remove')],
			inserts: [
				{ targetLevel: root, source: { code: ['note rootAdded', 'noteEnd'] } },
				{ targetLevel: child, source: { code: ['note childAdded', 'noteEnd'] } },
			],
		});
		expect(root.blocks).toContain(rootInsert);
		expect(child.blocks).toEqual([existing, childInsert]);
		expect(
			store.projectTransactions.apply({
				updates: [
					{ codeBlock: existing, code: ['note existing', 'noteEnd'] },
					{ codeBlock: childInsert, code: ['note childUpdated', 'noteEnd'] },
				],
			}).changed
		).toBe(true);
		expect(existing.name).toBe('existing');
		expect(childInsert.name).toBe('childUpdated');
		store.projectTransactions.apply({ deletes: [group] });
		expect(() =>
			store.projectTransactions.apply({ updates: [{ codeBlock: existing, code: ['note detached', 'noteEnd'] }] })
		).toThrow();
	});

	it('ignores entry assignments for non-execution blocks and retains the previous entry during incomplete edits', () => {
		const test = setup('8f4e/v1\nnote sample\nnoteEnd\nentry alternate\nmodule target\nmoduleEnd\nentryEnd');
		const { store, state, events, block, projectChanged, compilerChanged } = test;
		test.load();
		const sample = block('sample');
		const target = block('target');
		const before = serializeToProject(state);
		const beforeCheckpoint = vi.fn();
		events.on('beforeProjectEdit', beforeCheckpoint);
		projectChanged.mockClear();
		compilerChanged.mockClear();

		expect(
			store.projectTransactions.apply({ updates: [{ codeBlock: sample, entry: 'unused' }] }, { history: 'checkpoint' })
				.changed
		).toBe(false);
		expect(sample.entry).toBeUndefined();
		expect(serializeToProject(state)).toEqual(before);
		expect(beforeCheckpoint).not.toHaveBeenCalled();
		expect(projectChanged).not.toHaveBeenCalled();
		expect(compilerChanged).not.toHaveBeenCalled();

		store.projectTransactions.apply({ updates: [{ codeBlock: target, code: ['module target'], entry: 'unused' }] });
		expect(target.blockType).toBe('unknown');
		expect(target.entry).toBe('alternate');
		store.projectTransactions.apply({ updates: [{ codeBlock: target, code: ['module target', 'moduleEnd'] }] });
		expect(target.entry).toBe('alternate');
		expect(state.project.rootLevel.entries).toEqual(['alternate']);
	});

	it('treats generated environment source as downstream of global configuration', () => {
		const test = setup(
			'8f4e/v1\nnote settings\n; @config test 10\nnoteEnd\nentry main\ngroup child\ngroupEnd\nentryEnd'
		);
		const { store, state, block, projectChanged, compilerChanged } = test;
		test.load();
		projectChanged.mockClear();
		compilerChanged.mockClear();
		store.set('envConstantContributions.test', {
			'': ['; @config test 99', 'const TEST 99'],
			child: ['; @config test 98', 'const TEST 98'],
		});
		expect(block('env').code).toContain('const TEST 99');
		expect(block('child').childLevel!.blocks[0].code).toContain('const TEST 98');
		expect(state.editorConfig.test).toBe(10);
		expect(projectChanged).toHaveBeenCalledOnce();
		expect(compilerChanged).toHaveBeenCalledOnce();
		// Re-derive config after an unrelated authored edit; generated directives stay excluded.
		store.projectTransactions.apply({
			updates: [{ codeBlock: block('settings'), code: ['note settings', '; @config test 11', 'noteEnd'] }],
		});
		expect(state.editorConfig.test).toBe(11);
	});
});
