import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { createMockCodeBlock } from '@8f4e/editor-state-testing';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { describe, expect, it, vi } from 'vitest';
import { createHandle, setup } from './__tests__/setup';

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>(complete => {
		resolve = complete;
	});
	return { promise, resolve };
}
describe('project file saving', () => {
	it('saves and exports without opening a file first', async () => {
		const test = setup();
		await test.openMenu();
		expect(test.state.contextMenu.items.some(item => item.action === 'exportProject')).toBe(true);
		expect(test.keydown('s', { ctrlKey: true }).defaultPrevented).toBe(true);
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		await vi.waitFor(() => expect(test.handle.writable.close).toHaveBeenCalledOnce());
		await test.dispatchAsync('exportProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledTimes(2);
		expect(await test.handle.writable.write.mock.calls[1][0].text()).toContain('int value 1');
	});
	it('writes original long directive arguments rather than editor-local labels', async () => {
		const test = setup();
		const argument = 'abcd'.repeat(1024);
		test.store.projectTransactions.load(
			parseProjectSource(`8f4e/v1\nentry main\nmodule test\n; @future ${argument}\nmoduleEnd\nentryEnd`)
		);
		const block = test.state.project.rootLevel.blocks.find(block => block.name === 'test')!;
		expect(block.code[1]).toMatch(/^; @future \[long:\d+\]$/);
		await test.dispatchAsync('saveProject');
		const saved = await test.handle.writable.write.mock.calls[0][0].text();
		expect(saved).toContain(`; @future ${argument}`);
		expect(saved).not.toContain('[long:');
		test.store.projectTransactions.load(parseProjectSource(saved));
		expect(test.state.project.rootLevel.blocks.find(block => block.name === 'test')?.parsedDirectives[0].args).toEqual([
			argument,
		]);
	});
	it('adopts the exported destination for later saves', async () => {
		const test = setup();
		await test.dispatchAsync('importProject');
		const second = createHandle();
		test.browserWindow.showSaveFilePicker.mockResolvedValueOnce(second);
		await test.dispatchAsync('exportProject');
		await test.dispatchAsync('saveProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		expect(second.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
		expect(second.writable.write).toHaveBeenCalledTimes(2);
		expect(test.handle.writable.write).not.toHaveBeenCalled();
	});
	it.each([
		{ mode: 'edit', modifier: 'ctrlKey' },
		{ mode: 'edit', modifier: 'metaKey' },
		{ mode: 'view', modifier: 'ctrlKey' },
		{ mode: 'view', modifier: 'metaKey' },
	] as const)('starts the picker synchronously from $modifier+S in $mode mode', async ({ mode, modifier }) => {
		const test = setup({ mode });
		test.setCode('latest code');
		expect(test.keydown('S', { [modifier]: true }).defaultPrevented).toBe(true);
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		await vi.waitFor(() => expect(test.handle.writable.close).toHaveBeenCalledOnce());
		expect(await test.handle.writable.write.mock.calls[0][0].text()).toContain('latest code');
	});
	it.each([{ key: 's' }, { key: 'x', ctrlKey: true }])('ignores unrelated keys: $key', ({ key, ...modifiers }) => {
		const test = setup();
		expect(test.keydown(key, modifiers).defaultPrevented).toBe(false);
		expect(test.browserWindow.showSaveFilePicker).not.toHaveBeenCalled();
	});
	it.each(['demo', 'demo.wasm', 'demo.8f4e'])('uses the configured filename %s', async name => {
		const test = setup();
		test.store.projectTransactions.load(
			parseProjectSource(`8f4e/v1\nnote settings\n; @config export.fileName ${name}\nnoteEnd`)
		);
		await test.dispatchAsync('exportProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledWith(
			expect.objectContaining({ suggestedName: 'demo.8f4e' })
		);
	});
	it('reports denied permission and allows another save to the same file', async () => {
		const test = setup();
		await test.dispatchAsync('importProject');
		test.handle.requestPermission.mockResolvedValueOnce('denied');
		await test.dispatchAsync('saveProject');
		expect(test.state.console.logs.at(-1)?.message).toContain('Permission');
		expect(test.handle.createWritable).not.toHaveBeenCalled();
		await test.dispatchAsync('saveProject');
		expect(test.handle.writable.close).toHaveBeenCalledOnce();
	});
	it.each(['write', 'close'] as const)('aborts a failed %s and retains the previous destination', async failure => {
		const test = setup();
		await test.dispatchAsync('importProject');
		const second = createHandle();
		second.writable[failure].mockRejectedValueOnce(new Error('disk full'));
		test.browserWindow.showSaveFilePicker.mockResolvedValueOnce(second);
		await test.dispatchAsync('exportProject');
		expect(second.writable.abort).toHaveBeenCalledOnce();
		expect(test.state.console.logs.at(-1)?.message).toContain('disk full');
		await test.dispatchAsync('saveProject');
		expect(test.handle.writable.write).toHaveBeenCalledOnce();
	});
	it('retains the previous destination when Export is cancelled', async () => {
		const test = setup();
		await test.dispatchAsync('importProject');
		test.browserWindow.showSaveFilePicker.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
		await test.dispatchAsync('exportProject');
		await test.dispatchAsync('saveProject');
		expect(test.state.console.logs).toEqual([]);
		expect(test.handle.requestPermission).toHaveBeenCalledOnce();
		expect(test.handle.writable.write).toHaveBeenCalledOnce();
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
	});
	it('coalesces pickers and serializes overlapping saves in command order', async () => {
		const test = setup();
		const picked = deferred<typeof test.handle>();
		const write = deferred<void>();
		test.browserWindow.showSaveFilePicker.mockReturnValueOnce(picked.promise);
		test.handle.writable.write.mockReturnValueOnce(write.promise);
		test.setCode('first');
		const first = test.dispatchAsync('saveProject');
		test.setCode('second');
		const second = test.dispatchAsync('saveProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		picked.resolve(test.handle);
		await vi.waitFor(() => expect(test.handle.writable.write).toHaveBeenCalledOnce());
		write.resolve();
		await Promise.all([first, second]);
		expect(await test.handle.writable.write.mock.calls[0][0].text()).toContain('first');
		expect(await test.handle.writable.write.mock.calls[1][0].text()).toContain('second');
		expect(test.handle.writable.close.mock.invocationCallOrder[0]).toBeLessThan(
			test.handle.createWritable.mock.invocationCallOrder[1]
		);
	});
	it('uses the pending Export destination for an overlapping Save', async () => {
		const test = setup();
		await test.dispatchAsync('importProject');
		const second = createHandle();
		test.browserWindow.showSaveFilePicker.mockResolvedValueOnce(second);
		await Promise.all([test.dispatchAsync('exportProject'), test.dispatchAsync('saveProject')]);
		expect(second.writable.write).toHaveBeenCalledTimes(2);
		expect(test.handle.writable.write).not.toHaveBeenCalled();
	});
	it('finishes an accepted save after replacement without adopting the old destination', async () => {
		const test = setup();
		const picked = deferred<typeof test.handle>();
		test.browserWindow.showSaveFilePicker.mockReturnValueOnce(picked.promise);
		const save = test.dispatchAsync('saveProject');
		test.events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
		picked.resolve(test.handle);
		await save;
		expect(test.handle.writable.close).toHaveBeenCalledOnce();
		await test.dispatchAsync('saveProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledTimes(2);
	});
	it('retains the opened file across edits and snapshot restoration, but clears it on project replacement', async () => {
		const test = setup();
		await test.dispatchAsync('importProject');
		test.events.dispatch('enterEditMode');
		const block = test.state.project.rootLevel.blocks.find(block => block.name === 'test')!;
		const original = test.store.projectTransactions.capture();
		test.store.projectTransactions.apply({
			updates: [{ codeBlock: block, code: ['module test', 'int value 2', 'moduleEnd'] }],
		});
		const edited = test.store.projectTransactions.capture();
		test.store.projectTransactions.restore(original);
		test.store.projectTransactions.restore(edited);
		await test.dispatchAsync('saveProject');
		expect(test.browserWindow.showSaveFilePicker).not.toHaveBeenCalled();
		expect(await test.handle.writable.write.mock.calls[0][0].text()).toContain('int value 2');
		const second = createHandle();
		test.browserWindow.showSaveFilePicker.mockResolvedValueOnce(second);
		test.events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
		await test.dispatchAsync('saveProject');
		expect(test.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		expect(second.writable.close).toHaveBeenCalledOnce();
		expect(test.handle.writable.close).toHaveBeenCalledOnce();
	});
	it('finishes an accepted save after disposal', async () => {
		const test = setup();
		const picked = deferred<typeof test.handle>();
		test.browserWindow.showSaveFilePicker.mockReturnValueOnce(picked.promise);
		const save = test.dispatchAsync('saveProject');
		test.disposePlugin();
		picked.resolve(test.handle);
		await save;
		expect(test.handle.writable.close).toHaveBeenCalledOnce();
	});
	it('keeps file destinations and shortcuts isolated between editors', async () => {
		const first = setup();
		const second = setup();
		await first.dispatchAsync('importProject');
		await second.dispatchAsync('saveProject');
		expect(first.handle.writable.write).not.toHaveBeenCalled();
		expect(second.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
		first.disposePlugin();
		expect(second.keydown('s', { metaKey: true }).defaultPrevented).toBe(true);
		await vi.waitFor(() => expect(second.handle.writable.close).toHaveBeenCalledTimes(2));
		expect(second.browserWindow.showSaveFilePicker).toHaveBeenCalledOnce();
	});
	it('downloads every save when the save picker is unavailable', async () => {
		const test = setup();
		Reflect.deleteProperty(test.browserWindow, 'showSaveFilePicker');
		await test.dispatchAsync('saveProject');
		await test.dispatchAsync('saveProject');
		expect(test.link.download).toBe('project.8f4e');
		expect(test.link.click).toHaveBeenCalledTimes(2);
		expect(test.browserWindow.URL.revokeObjectURL).toHaveBeenCalledTimes(2);
	});
	it('serializes the whole root project while viewing a group', async () => {
		const test = setup();
		const nested = createMockCodeBlock({
			code: ['module voice', 'moduleEnd'],
			blockType: 'module',
			entry: 'main',
			creationIndex: 2,
		});
		test.state.project.rootLevel.blocks.push(
			createMockCodeBlock({
				name: 'Audio',
				code: ['group Audio', 'groupEnd'],
				entry: 'main',
				childLevel: { entries: [], path: '', blocks: [nested] },
				creationIndex: 1,
			})
		);
		test.state.project.activeLevel = test.state.project.rootLevel.blocks.find(block => block.name === 'Audio')!
			.childLevel!;
		await test.dispatchAsync('saveProject');
		const project = parseProjectSource(await test.handle.writable.write.mock.calls[0][0].text());
		expect(getProjectModules(project)[0].code).toContain('int value 1');
		expect(getProjectModules(getProjectGroups(project)[0])[0].code).toEqual(nested.code);
	});
	it.each(['saveProject', 'exportProject'])('reports incomplete source before %s opens a picker', async action => {
		const test = setup();
		// Give the serializer incomplete source directly to exercise its error handling.
		test.state.project.rootLevel.blocks.find(block => block.name === 'test')!.code = ['module unfinished'];
		await test.dispatchAsync(action);
		expect(test.browserWindow.showSaveFilePicker).not.toHaveBeenCalled();
		expect(test.state.console.logs.at(-1)?.message).toContain('Failed to serialize project');
	});
});

it('removes its menus, commands, and shortcut on disposal', async () => {
	const test = setup();
	test.disposePlugin();
	await test.openMenu();
	expect(test.state.contextMenu.items.some(item => item.action === 'exportProject')).toBe(false);
	expect(test.state.contextMenu.items.some(item => item.action === 'importProject')).toBe(false);
	expect(test.keydown('s', { ctrlKey: true }).defaultPrevented).toBe(false);
	await test.dispatchAsync('importProject');
	await test.dispatchAsync('saveProject');
	await test.dispatchAsync('exportProject');
	expect(test.browserWindow.showOpenFilePicker).not.toHaveBeenCalled();
	expect(test.browserWindow.showSaveFilePicker).not.toHaveBeenCalled();
});
