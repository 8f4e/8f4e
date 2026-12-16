import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { undoRedoPlugin } from '@8f4e/editor-plugin-undo-redo';
import { EMPTY_DEFAULT_PROJECT, insertCodeBlock } from '@8f4e/editor-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADD_EXAMPLE_MODULE, EXAMPLE_MODULES_MENU } from './categoryMenu';
import { createExampleModulesPlugin } from './index';

const cleanups: Array<() => void> = [];
const publicSource = (code: string, type = 'module') =>
	`8f4e/v1\n${type === 'module' ? 'entry main\n' : ''}${code}${type === 'module' ? '\nentryEnd' : ''}`;
const mainCode = 'module target\n; @public\nuse dep\nmoduleEnd';
const dependencyCode = 'constants dep\n; @public\nconst VALUE 1\nconstantsEnd';

function setup({
	sources = new Map([
		['audio/target', vi.fn(async () => publicSource(mainCode))],
		['constants/dep', vi.fn(async () => publicSource(dependencyCode, 'constants'))],
	]),
	mode = 'edit',
	installed = true,
	withHistory = false,
}: {
	sources?: ReadonlyMap<string, () => Promise<string>>;
	mode?: 'edit' | 'view';
	installed?: boolean;
	withHistory?: boolean;
} = {}) {
	const { store, state, events, dispatchAsync, install, dispose } = createPluginTestHarness();
	cleanups.push(dispose);
	if (withHistory) install(undoRedoPlugin);
	const disposePlugin = installed ? install(createExampleModulesPlugin({ sources })) : () => {};
	events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
	events.dispatch(mode === 'edit' ? 'enterEditMode' : 'exitToViewMode');
	const addModule = (slug = 'target', x = 100, y = 112) => dispatchAsync(ADD_EXAMPLE_MODULE, { slug, x, y });
	return { store, events, dispatchAsync, state, disposePlugin, addModule };
}

afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
	vi.restoreAllMocks();
});

describe('example modules plugin', () => {
	it('places dependencies in fixed horizontal grid slots independent of contributed width', async () => {
		const test = setup();
		const contribution = test.store.layout.createContribution();
		const unsubscribe = test.store.layout.subscribe({
			request: ({ codeBlock }) => {
				if (codeBlock.name === 'target') {
					contribution.update(codeBlock, { gaps: [], minGridWidth: 60 });
				}
			},
		});
		cleanups.push(() => {
			unsubscribe();
			contribution.dispose();
		});
		await test.addModule();
		const target = test.state.project.activeLevel.blocks.find(block => block.name === 'target')!;
		const dependency = test.state.project.activeLevel.blocks.find(block => block.name === 'dep')!;
		expect(target.width).toBe(60 * test.state.viewport.vGrid);
		expect(dependency.gridX).toBe(target.gridX + 40);
		expect(dependency.gridY).toBe(target.gridY);
	});

	it('opens categories through contributed menu items, supports Back, and inserts the selected module and dependency', async () => {
		const test = setup();
		const position = { x: 100, y: 240 };
		test.events.dispatch('contextmenu', position);
		await vi.waitFor(() =>
			expect(test.state.contextMenu.items.some(item => item.title?.includes('Add Built-in Block'))).toBe(true)
		);
		const click = (title: string) => {
			const menuItemIndex = test.state.contextMenu.items.findIndex(item => item.title?.includes(title));
			test.events.dispatch('activateContextMenuItem', { ...position, index: menuItemIndex });
		};
		click('Add Built-in Block');
		await vi.waitFor(() => expect(test.state.contextMenu.items.some(item => item.title?.includes('Audio'))).toBe(true));
		click('Audio');
		await vi.waitFor(() =>
			expect(test.state.contextMenu.items.some(item => item.action === ADD_EXAMPLE_MODULE)).toBe(true)
		);
		click('Back');
		await vi.waitFor(() => expect(test.state.contextMenu.items.some(item => item.title?.includes('Audio'))).toBe(true));
		click('Audio');
		await vi.waitFor(() =>
			expect(test.state.contextMenu.items.some(item => item.action === ADD_EXAMPLE_MODULE)).toBe(true)
		);
		click('Back');
		await vi.waitFor(() => expect(test.state.contextMenu.items.some(item => item.title?.includes('Audio'))).toBe(true));
		click('Audio');
		await vi.waitFor(() =>
			expect(test.state.contextMenu.items.some(item => item.action === ADD_EXAMPLE_MODULE)).toBe(true)
		);
		click('Target');
		await vi.waitFor(() =>
			expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep'])
		);
		expect(test.state.contextMenu.open).toBe(false);
		const [target, dep] = test.state.project.activeLevel.blocks.slice(1);
		expect(target.code).not.toContain('; @public');
		expect(target.gridX).toBe(Math.round((test.state.viewport.x + position.x) / test.state.viewport.vGrid));
		expect(target.gridY).toBe(Math.round((test.state.viewport.y + position.y) / test.state.viewport.hGrid));
		expect(dep.gridX).toBe(target.gridX + 40);
		expect(dep.gridY).toBe(target.gridY);
	});

	it('skips existing dependencies while preserving repeated module names', async () => {
		const test = setup();
		await test.addModule();
		await test.addModule();
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep', 'target']);
	});

	it('deduplicates repeated dependencies in the batch', async () => {
		const test = setup({
			sources: new Map([
				['audio/target', async () => publicSource('module target\n; @public\nuse dep\nuse dep\nmoduleEnd')],
				['constants/dep', async () => publicSource(dependencyCode, 'constants')],
			]),
		});
		await test.addModule();
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep']);
	});

	it('publishes one project and compiler-input revision and undoes/redoes the whole import once', async () => {
		const test = setup({ withHistory: true });
		const projectRevision = test.state.projectChange.revision;
		const compilerInputRevision = test.state.compilerInputRevision;
		const onProjectChange = vi.fn();
		const onCompilerInputChange = vi.fn();
		test.store.subscribe('projectChange', onProjectChange);
		test.store.subscribe('compilerInputRevision', onCompilerInputChange);

		await test.addModule();

		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
		expect(onProjectChange).toHaveBeenCalledTimes(1);
		expect(onProjectChange).toHaveBeenCalledExactlyOnceWith({
			revision: projectRevision + 1,
			kind: 'edit',
			history: 'checkpoint',
		});
		expect(test.state.compilerInputRevision).toBe(compilerInputRevision + 1);
		expect(onCompilerInputChange).toHaveBeenCalledTimes(1);
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep']);

		test.events.dispatch('undo');
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env']);
		test.events.dispatch('redo');
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep']);
	});

	it('does not confuse a dependency with a different block type of the same name', async () => {
		const test = setup();
		insertCodeBlock(test.store, { code: ['module dep', 'moduleEnd'], x: 400, y: 100 });
		await test.addModule();
		expect(
			test.state.project.activeLevel.blocks.filter(block => block.name === 'dep').map(block => block.blockType)
		).toEqual(['module', 'constants']);
	});

	it('loads a module without dependencies', async () => {
		const test = setup({
			sources: new Map([['audio/simple', async () => publicSource('module simple\n; @public\nmoduleEnd')]]),
		});
		await test.addModule('simple');
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'simple']);
	});

	it('does not treat an ignored reserved root env insertion as a created example block', async () => {
		const test = setup({
			sources: new Map([
				[
					'constants/env',
					async () => publicSource('constants env\n; @public\nconst VALUE 1\nconstantsEnd', 'constants'),
				],
			]),
		});
		const root = test.state.project.rootLevel;
		const environment = root.blocks[0];
		await test.addModule('env');
		expect(root.blocks).toEqual([environment]);
		expect(environment.code).not.toContain('const VALUE 1');
	});

	it('inserts a public configuration note without creating executable modules', async () => {
		const test = setup({
			sources: new Map([
				[
					'settings/sample',
					async () => '8f4e/v1\nnote sampleSettings\n; @public\n; @config testSetting sample\nnoteEnd',
				],
			]),
		});
		await test.addModule('sample');

		expect(test.state.project.activeLevel.blocks.map(block => block.blockType)).toEqual(['constants', 'note']);
		expect(test.state.project.activeLevel.blocks[1].name).toBe('sampleSettings');
		expect(test.state.project.activeLevel.blocks[1].code).not.toContain('; @public');
		expect(test.state.project.activeLevel.blocks[1].code).toContain('; @config testSetting sample');
	});

	it('continues inserting available dependencies when one chunk fails', async () => {
		const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const test = setup({
			sources: new Map([
				['audio/target', async () => publicSource('module target\n; @public\nuse unavailable\nuse dep\nmoduleEnd')],
				[
					'constants/unavailable',
					async () => {
						throw new Error('Chunk unavailable');
					},
				],
				['constants/dep', async () => publicSource(dependencyCode, 'constants')],
			]),
		});
		await test.addModule();
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target', 'dep']);
		expect(warning).toHaveBeenCalledWith('Failed to load dependency: unavailable', expect.any(Error));
	});

	it('hides the menu and does not load source in view mode', async () => {
		const load = vi.fn(async () => publicSource(mainCode));
		const test = setup({ mode: 'view', sources: new Map([['audio/target', load]]) });
		await test.dispatchAsync('contextmenu', { x: 100, y: 112 });
		expect(test.state.contextMenu.items.some(item => item.submenu?.menu === EXAMPLE_MODULES_MENU)).toBe(false);
		await test.addModule();
		expect(load).not.toHaveBeenCalled();
	});

	it.each([false, true])(
		'removes the main menu contribution when omitted or disposed: installed=%s',
		async installed => {
			const test = setup({ installed });
			if (installed) test.disposePlugin();
			await test.dispatchAsync('contextmenu', { x: 100, y: 112 });
			expect(test.state.contextMenu.items.some(item => item.submenu?.menu === EXAMPLE_MODULES_MENU)).toBe(false);
			test.events.dispatch(ADD_EXAMPLE_MODULE, { slug: 'target', x: 100, y: 112 });
			expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env']);
		}
	);

	it('does not insert source whose load finishes after disposal', async () => {
		let finish!: (source: string) => void;
		const pending = new Promise<string>(resolve => {
			finish = resolve;
		});
		const test = setup({ sources: new Map([['audio/target', () => pending]]) });
		const insertion = test.addModule();
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'module:target', message: 'Loading module target...', status: 'loading' },
		]);
		test.disposePlugin();
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		finish(publicSource(mainCode));
		await insertion;
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env']);
	});

	it('does not insert any blocks when dependency loading finishes after disposal', async () => {
		let finish!: (source: string) => void;
		const pending = new Promise<string>(resolve => {
			finish = resolve;
		});
		const loadDependency = vi.fn(() => pending);
		const test = setup({
			sources: new Map([
				['audio/target', async () => publicSource(mainCode)],
				['constants/dep', loadDependency],
			]),
		});
		const insertion = test.addModule();
		await vi.waitFor(() => expect(loadDependency).toHaveBeenCalledOnce());
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'module:dep', message: 'Loading module dep...', status: 'loading' },
		]);
		test.disposePlugin();
		expect(test.state.loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		finish(publicSource(dependencyCode, 'constants'));
		await insertion;
		expect(test.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env']);
	});

	it('isolates menus, source caches, and disposal between editors', async () => {
		const load = vi.fn(async () => publicSource('module target\n; @public\nmoduleEnd'));
		const sources = new Map([['audio/target', load]]);
		const first = setup({ sources });
		const second = setup({ sources });
		await first.addModule();
		first.disposePlugin();
		await second.addModule();
		expect(load).toHaveBeenCalledTimes(2);
		expect(second.state.project.activeLevel.blocks.map(block => block.name)).toEqual(['env', 'target']);
	});
});
