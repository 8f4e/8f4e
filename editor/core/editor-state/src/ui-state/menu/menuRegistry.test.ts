import { createMockCodeBlock, createMockState } from '@8f4e/editor-state-testing';
import { describe, expect, it } from 'vitest';
import createMenuRegistry from './menuRegistry';

describe('menu registry', () => {
	it('keeps main-menu and block-menu contributions separate', () => {
		const registry = createMenuRegistry();
		const state = createMockState();
		const codeBlock = createMockCodeBlock();
		const unregister = registry.registerItem('mainMenu', ({ state }) => ({ title: state.editorMode, action: 'mode' }));
		registry.registerItem('codeBlockMenu', ({ codeBlock }) => ({ title: codeBlock.name, action: 'inspect' }));
		expect(registry.getItems('mainMenu', { state })).toEqual([{ title: 'edit', action: 'mode' }]);
		expect(registry.getItems('codeBlockMenu', { state, codeBlock })).toEqual([
			{ title: codeBlock.name, action: 'inspect' },
		]);
		state.editorMode = 'view';
		expect(registry.getItems('mainMenu', { state })).toEqual([{ title: 'view', action: 'mode' }]);
		unregister();
		expect(registry.getItems('mainMenu', { state })).toEqual([]);
	});

	it('derives items from the current context in registration order and supports removal', () => {
		const registry = createMenuRegistry();
		const state = createMockState();
		const codeBlock = createMockCodeBlock({ name: 'first' });
		const unregister = registry.registerItem('codeBlockMenu', ({ codeBlock }) => ({
			title: codeBlock.name,
			action: 'inspect',
		}));
		registry.registerItem('codeBlockMenu', ({ state }) =>
			state.editorMode === 'edit' ? { title: 'Edit action', action: 'edit' } : undefined
		);
		expect(registry.getItems('codeBlockMenu', { state, codeBlock }).map(item => item.title)).toEqual([
			'first',
			'Edit action',
		]);
		codeBlock.name = 'updated';
		state.editorMode = 'view';
		expect(registry.getItems('codeBlockMenu', { state, codeBlock })).toEqual([{ title: 'updated', action: 'inspect' }]);
		unregister();
		unregister();
		expect(registry.getItems('codeBlockMenu', { state, codeBlock })).toEqual([]);
	});
	it('generates sync and async menus with current state and typed payloads, and unregisters them', async () => {
		const registry = createMenuRegistry();
		const state = createMockState();
		registry.registerMenu('status', state => [{ title: state.editorMode, isSectionTitle: true }]);
		const unregister = registry.registerMenu('details', async (state, { name }: { name: string }) => [
			{ title: `${state.editorMode}: ${name}`, isSectionTitle: true },
		]);
		expect(registry.generateMenu({ menu: 'status' }, state)).toEqual([{ title: 'edit', isSectionTitle: true }]);
		state.editorMode = 'view';
		await expect(registry.generateMenu({ menu: 'details', payload: { name: 'target' } }, state)).resolves.toEqual([
			{ title: 'view: target', isSectionTitle: true },
		]);
		unregister();
		expect(() => registry.generateMenu({ menu: 'details' }, state)).toThrow();
		expect(registry.generateMenu({ menu: 'status' }, state)).toEqual([{ title: 'view', isSectionTitle: true }]);
	});
});
