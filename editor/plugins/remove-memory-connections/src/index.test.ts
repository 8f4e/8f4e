import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { matchRuntimeDirectives, serializeToProject } from '@8f4e/editor-state';
import { getMemoryTargetAtSourceLine } from '@8f4e/editor-state/memory';
import { describe, expect, it, onTestFinished } from 'vitest';
import { removeMemoryConnectionsPlugin } from './index';

function setup(
	code = ['module target', 'float value &other:output', 'moduleEnd'],
	installed = true,
	mode: 'edit' | 'view' = 'edit'
) {
	const { store, state, events, dispatchAsync, install, dispose, publishCompileResult } = createPluginTestHarness();
	onTestFinished(dispose);
	events.dispatch(mode === 'edit' ? 'enterEditMode' : 'exitToViewMode');
	const disposePlugin = installed ? install(removeMemoryConnectionsPlugin) : () => {};
	events.dispatch('loadProject', {
		project: parseProjectSource(
			`8f4e/v1\nconstants env\n; @pos 120 60\nconstantsEnd\nentry main\n${code.join('\n')}\nentryEnd`
		),
	});
	events.dispatch(mode === 'edit' ? 'enterEditMode' : 'exitToViewMode');
	const block = state.project.rootLevel.blocks.find(candidate => candidate.name === 'target')!;

	const openMenu = () => dispatchAsync('contextmenu', { x: block.x + 8, y: block.y + 8 });
	return { store, state, events, block, disposePlugin, openMenu, publishCompileResult };
}

describe('remove memory connections plugin', () => {
	it('publishes the edited source before advancing compilation, and ignores repeated removal', () => {
		const test = setup();
		const revision = test.state.compilerInputRevision;
		const projectRevision = test.state.projectChange.revision;
		const sources: string[][] = [];
		test.store.subscribe('compilerInputRevision', () => sources.push([...test.block.code]));
		test.events.dispatch('removeConnections', { codeBlock: test.block });
		expect(test.block.code).toEqual(['module target', 'float value', 'moduleEnd']);
		expect(test.state.compilerInputRevision).toBe(revision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
		expect(sources).toEqual([test.block.code]);

		test.events.dispatch('removeConnections', { codeBlock: test.block });
		expect(test.state.compilerInputRevision).toBe(revision + 1);
		expect(test.state.projectChange.revision).toBe(projectRevision + 1);
	});

	it('targets the clicked block through the menu and disables the action after removal', async () => {
		const test = setup();
		const other = test.state.project.rootLevel.blocks.find(block => block !== test.block)!;
		test.state.project.activeLevel.selectedBlock = other;
		const originalOtherCode = [...other.code];
		await test.openMenu();
		const index = test.state.contextMenu.items.findIndex(item => item.action === 'removeConnections');
		expect(index).toBeGreaterThanOrEqual(0);
		expect(test.state.contextMenu.items[index]).toMatchObject({
			title: expect.stringContaining('Remove connections'),
			payload: { codeBlock: test.block },
		});
		test.events.dispatch('activateContextMenuItem', {
			x: test.block.x + 8,
			y: test.block.y + 8,
			index,
		});
		expect(test.state.contextMenu.open).toBe(false);
		expect(test.block.code[1]).toBe('float value');
		expect(other.code).toEqual(originalOtherCode);
		await test.openMenu();
		expect(test.state.contextMenu.items).toContainEqual({ title: 'Remove connections', disabled: true });
	});

	it('removes a continuation default through the menu and recompiles the edited project', async () => {
		const code = [
			'module source',
			'float output 1',
			'moduleEnd',
			'module target',
			'float value',
			'- &source:output',
			'moduleEnd',
		];
		const source = `8f4e/v1\nconstants env\n; @pos 120 60\nconstantsEnd\nentry main\n${code.join('\n')}\nentryEnd`;
		await expect(compileProject(parseProjectSource(source))).resolves.toBeDefined();

		const test = setup(code);
		await test.openMenu();
		const index = test.state.contextMenu.items.findIndex(item => item.action === 'removeConnections');
		expect(index).toBeGreaterThanOrEqual(0);
		expect(test.state.contextMenu.items[index].disabled).not.toBe(true);

		test.events.dispatch('activateContextMenuItem', {
			x: test.block.x + 8,
			y: test.block.y + 8,
			index,
		});

		expect(test.block.code).toEqual(['module target', 'float value', 'moduleEnd']);
		await expect(compileProject(serializeToProject(test.state))).resolves.toBeDefined();
		await test.openMenu();
		expect(test.state.contextMenu.items).toContainEqual({ title: 'Remove connections', disabled: true });
	});

	it('keeps an inline watch attached to its declaration after removing a continuation default', async () => {
		const code = [
			'module source',
			'float output 1',
			'moduleEnd',
			'module target',
			'float value',
			'- &source:output ; @w',
			'moduleEnd',
		];
		const source = `8f4e/v1\nconstants env\n; @pos 120 60\nconstantsEnd\nentry main\n${code.join('\n')}\nentryEnd`;
		const compiledBefore = await compileProject(parseProjectSource(source), { includeStackAnalysis: true });

		const test = setup(code);
		test.publishCompileResult(compiledBefore, test.state.compilerInputRevision);
		const watchBefore = matchRuntimeDirectives(test.block.parsedDirectives, [{ name: 'watch', aliases: ['w'] }]);
		expect(watchBefore).toHaveLength(1);
		expect(getMemoryTargetAtSourceLine(test.state, test.block, watchBefore[0].sourceLineIndex)?.target).toBeDefined();

		await test.openMenu();
		const index = test.state.contextMenu.items.findIndex(item => item.action === 'removeConnections');
		expect(index).toBeGreaterThanOrEqual(0);
		test.events.dispatch('activateContextMenuItem', {
			x: test.block.x + 8,
			y: test.block.y + 8,
			index,
		});

		expect(test.block.code).toEqual(['module target', 'float value ; @w', 'moduleEnd']);

		const compiledAfter = await compileProject(serializeToProject(test.state), { includeStackAnalysis: true });
		test.publishCompileResult(compiledAfter, test.state.compilerInputRevision);
		const watchAfter = matchRuntimeDirectives(test.block.parsedDirectives, [{ name: 'watch', aliases: ['w'] }]);
		expect(watchAfter).toHaveLength(1);
		expect(getMemoryTargetAtSourceLine(test.state, test.block, watchAfter[0].sourceLineIndex)?.target).toBeDefined();
	});

	it('preserves an existing declaration comment while keeping an inline watch attached', async () => {
		const code = [
			'module source',
			'float output 1',
			'moduleEnd',
			'module target',
			'float value ; keep this note',
			'- &source:output ; @w',
			'moduleEnd',
		];
		const source = `8f4e/v1\nconstants env\n; @pos 120 60\nconstantsEnd\nentry main\n${code.join('\n')}\nentryEnd`;
		const compiledBefore = await compileProject(parseProjectSource(source), { includeStackAnalysis: true });

		const test = setup(code);
		test.publishCompileResult(compiledBefore, test.state.compilerInputRevision);
		const watchBefore = matchRuntimeDirectives(test.block.parsedDirectives, [{ name: 'watch', aliases: ['w'] }]);
		expect(watchBefore).toHaveLength(1);
		expect(getMemoryTargetAtSourceLine(test.state, test.block, watchBefore[0].sourceLineIndex)?.target).toBeDefined();

		await test.openMenu();
		const index = test.state.contextMenu.items.findIndex(item => item.action === 'removeConnections');
		expect(index).toBeGreaterThanOrEqual(0);
		test.events.dispatch('activateContextMenuItem', {
			x: test.block.x + 8,
			y: test.block.y + 8,
			index,
		});

		expect(test.block.code).toEqual(['module target', 'float value ; @w', '; keep this note', 'moduleEnd']);

		const compiledAfter = await compileProject(serializeToProject(test.state), { includeStackAnalysis: true });
		test.publishCompileResult(compiledAfter, test.state.compilerInputRevision);
		const watchAfter = matchRuntimeDirectives(test.block.parsedDirectives, [{ name: 'watch', aliases: ['w'] }]);
		expect(watchAfter).toHaveLength(1);
		expect(getMemoryTargetAtSourceLine(test.state, test.block, watchAfter[0].sourceLineIndex)?.target).toBeDefined();
	});

	it('leaves local references unchanged and disables the menu action', async () => {
		const code = ['module target', 'float value &local', 'moduleEnd'];
		const test = setup(code);
		const revision = test.state.compilerInputRevision;
		const projectRevision = test.state.projectChange.revision;
		await test.openMenu();
		expect(test.state.contextMenu.items).toContainEqual({ title: 'Remove connections', disabled: true });
		test.events.dispatch('removeConnections', { codeBlock: test.block });
		expect(test.block.code).toEqual(code);
		expect(test.state.compilerInputRevision).toBe(revision);
		expect(test.state.projectChange.revision).toBe(projectRevision);
	});

	it('hides the action and does not edit in view mode', async () => {
		const test = setup(undefined, true, 'view');
		const code = [...test.block.code];
		const revision = test.state.compilerInputRevision;
		const projectRevision = test.state.projectChange.revision;
		await test.openMenu();
		expect(test.state.contextMenu.items.some(item => item.action === 'removeConnections')).toBe(false);
		test.events.dispatch('removeConnections', { codeBlock: test.block });
		expect(test.block.code).toEqual(code);
		expect(test.state.compilerInputRevision).toBe(revision);
		expect(test.state.projectChange.revision).toBe(projectRevision);
	});

	it.each([false, true])('has no menu or handler when omitted or disposed: installed=%s', async installed => {
		const test = setup(undefined, installed);
		if (installed) test.disposePlugin();
		const code = [...test.block.code];
		await test.openMenu();
		expect(test.state.contextMenu.items.some(item => item.action === 'removeConnections')).toBe(false);
		test.events.dispatch('removeConnections', { codeBlock: test.block });
		expect(test.block.code).toEqual(code);
	});

	it('keeps actions isolated between editor instances', () => {
		const first = setup();
		const second = setup();
		first.events.dispatch('removeConnections', { codeBlock: first.block });
		expect(first.block.code[1]).toBe('float value');
		expect(second.block.code[1]).toBe('float value &other:output');
		first.disposePlugin();
		second.events.dispatch('removeConnections', { codeBlock: second.block });
		expect(second.block.code[1]).toBe('float value');
	});
});
