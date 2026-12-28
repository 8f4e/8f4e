import { parseProjectSource } from '@8f4e/compiler';
import { createPluginTestHarness } from '@8f4e/editor-plugin-testing';
import { claimGapFocus, resolveConfigSource, resolveConfigValue, serializeToProject } from '@8f4e/editor-state';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localFileLoaderPlugin } from './index';
import { createLocalFolders } from './localFolders';
import { resolveLocalSource } from './resolveLocalPath';

vi.mock('./localFolders', () => ({ createLocalFolders: vi.fn() }));

function setup(directive: string, initialAccess: 'connect' | 'connected' = 'connected') {
	const harness = createPluginTestHarness();
	onTestFinished(harness.dispose);
	const { events, store, state } = harness;
	store.registerConfigSchemas({
		bin: {
			root: 'bin',
			scope: 'group',
			schema: { type: 'object', additionalProperties: { type: 'binary' } },
		},
	});
	const bytes = Uint8Array.of(42);
	const approved = new Set<string>();
	const connect = vi.fn(async () => {
		approved.add(state.project.id);
	});
	const read = vi.fn<ReturnType<typeof createLocalFolders>['read']>(async () =>
		approved.has(state.project.id) ? bytes : undefined
	);
	const list = vi.fn<ReturnType<typeof createLocalFolders>['list']>(async path => {
		if (!approved.has(state.project.id)) return { status: 'connect' };
		return { status: 'done', files: path === 'drums/' ? ['drums/kit/'] : [`${path}Kick%20%25.pcm`] };
	});
	const status = vi.fn<ReturnType<typeof createLocalFolders>['status']>(async () =>
		approved.has(state.project.id) ? 'connected' : 'connect'
	);
	vi.mocked(createLocalFolders).mockImplementation(() => ({
		connect,
		read,
		list,
		status,
		dispose: vi.fn(),
	}));
	harness.install(localFileLoaderPlugin);
	const project = parseProjectSource(`8f4e/v1\nnote assets\n${directive}\nnoteEnd`);
	const load = (projectId?: string) => events.dispatch('loadProject', { project, projectId });
	if (initialAccess === 'connected') approved.add('restored');
	load('restored');
	const block = () => state.project.activeLevel.blocks.find(block => block.name === 'assets')!;
	const rows = (count: number) => vi.waitFor(() => expect(block().gaps[0]?.heightInRows ?? 0).toBe(count));
	const select = (...keys: string[]) => {
		const codeBlock = block();
		const focusTarget = codeBlock.gaps[0].focusTarget!;
		claimGapFocus(store, codeBlock, focusTarget);
		for (const key of keys) {
			events.dispatch('focusedGapKeyDown', {
				codeBlock,
				focusTarget,
				key,
				ctrlKey: false,
				metaKey: false,
				altKey: false,
				shiftKey: false,
				leaveFocus: vi.fn(),
			});
		}
	};
	return {
		...harness,
		block,
		rows,
		select,
		read,
		list,
		status,
		connect,
		bytes,
		value: () => resolveConfigValue(state, '', 'bin.kick'),
		replace: load,
	};
}

it('connects a direct load in view mode without listing files or editing source, then isolates the next project', async () => {
	const test = setup('; @loadLocal bin.kick drums/kick.pcm', 'connect');
	test.store.set('editorMode', 'view');
	await test.rows(1);
	expect(resolveConfigSource(test.state, '', 'bin.kick')).toMatchObject({
		providerId: 'local-file-loader',
		pending: true,
	});
	expect(test.value()).toBeUndefined();
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
	expect(test.state.loadingIndicators.some(indicator => indicator.status === 'failed')).toBe(false);
	const revision = test.state.projectChange;
	test.select('Enter');
	expect(test.connect).toHaveBeenCalledWith('drums');
	await vi.waitFor(() => expect(test.value()).toEqual(test.bytes));
	expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBeFalsy();
	await test.rows(0);
	expect(test.list).not.toHaveBeenCalled();
	expect(test.state.projectChange).toBe(revision);
	test.replace();
	await test.rows(1);
	expect(test.value()).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBe(true);
	expect(createLocalFolders).toHaveBeenLastCalledWith(test.state.project.id);
	expect(test.connect).toHaveBeenCalledOnce();
});

it('navigates with the keyboard, changes only the picked path and restores it on undo', async () => {
	const test = setup('; @loadLocal bin.kick drums/ browse');
	await test.rows(2);
	expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBe(true);
	expect(test.read).not.toHaveBeenCalled();
	const original = test.store.projectTransactions.capture();
	const revision = test.state.projectChange;
	test.select('Enter');
	await test.rows(3);
	test.select('Enter');
	await test.rows(2);
	test.select('Enter');
	await test.rows(3);
	test.store.set('editorMode', 'view');
	test.select('ArrowDown', 'Enter');
	expect(test.state.projectChange).toBe(revision);
	test.store.set('editorMode', 'edit');
	test.select('Enter');
	await vi.waitFor(() => expect(test.value()).toEqual(test.bytes));
	expect(serializeToProject(test.state).notes[0].code).toContain(
		'; @loadLocal bin.kick drums/kit/Kick%20%25.pcm browse'
	);
	expect(test.state.projectChange).toMatchObject({ kind: 'edit', history: 'checkpoint' });
	test.store.projectTransactions.restore(original);
	await test.rows(2);
	expect(test.value()).toBeUndefined();
	expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBe(true);
});

it('keeps a failed file pending and reports the read error at its directive', async () => {
	const test = setup('; @loadLocal bin.kick drums/kick.pcm', 'connect');
	await test.rows(1);
	test.read.mockRejectedValueOnce(new Error('Local file not found: drums/kick.pcm'));
	test.select('Enter');
	await vi.waitFor(() =>
		expect(test.state.codeErrors['runtime-directives']).toContainEqual(
			expect.objectContaining({ lineNumber: 1, message: expect.stringContaining('Local file not found') })
		)
	);
	expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBe(true);
	expect(test.value()).toBeUndefined();
});

it.each(['connect', 'reconnect'] as const)(
	'offers %s after a folder becomes unavailable during browsing',
	async status => {
		const test = setup('; @loadLocal bin.kick drums/ browse', 'connect');
		await test.rows(1);
		test.select('Enter');
		await test.rows(2);
		test.store.set('editorMode', 'edit');
		test.list.mockResolvedValueOnce({ status: 'done', files: ['drums/kit/first', 'drums/kit/second'] });
		test.select('Enter');
		await test.rows(4);
		test.select('ArrowDown', 'Enter');
		await vi.waitFor(() => expect(test.value()).toEqual(test.bytes));
		test.read.mockResolvedValueOnce(undefined);
		test.list.mockResolvedValueOnce({ status });
		test.select('ArrowDown', 'Enter');
		await test.rows(1);
		expect(test.value()).toBeUndefined();
		expect(resolveConfigSource(test.state, '', 'bin.kick')?.pending).toBe(true);
		expect(test.state.codeErrors['runtime-directives']).toEqual([]);
		expect(test.read).toHaveBeenLastCalledWith('drums/kit/second', expect.any(AbortSignal));
		test.select('Enter');
		expect(test.connect).toHaveBeenLastCalledWith('drums');
		await vi.waitFor(() => expect(test.value()).toEqual(test.bytes));
	}
);

it('refreshes direct and browsing controls only for the alias of a failed read', async () => {
	const test = setup(
		[
			'; @loadLocal bin.snare drums/snare',
			'; @loadLocal bin.kick drums/ browse',
			'; @loadLocal bin.loop loops/loop',
			'; @loadLocal bin.samples loops/ browse',
		].join('\n')
	);
	await vi.waitFor(() => expect(test.block().gaps.map(gap => gap.heightInRows)).toEqual([2, 2]));
	test.store.set('editorMode', 'edit');
	test.select('Enter');
	await test.rows(3);
	test.status.mockClear().mockResolvedValueOnce('reconnect');
	test.list.mockClear().mockResolvedValueOnce({ status: 'reconnect' });
	test.read.mockResolvedValueOnce(undefined);
	test.select('ArrowDown', 'Enter');
	await vi.waitFor(() => expect(test.block().gaps.map(gap => gap.heightInRows)).toEqual([1, 1, 2]));
	expect(test.status.mock.calls.map(([alias]) => alias)).toEqual(['drums']);
	expect(test.list.mock.calls.map(([path]) => path)).toEqual(['drums/kit/']);
	test.select('Enter');
	expect(test.connect).toHaveBeenLastCalledWith('drums');
	await vi.waitFor(() => expect(test.value()).toEqual(test.bytes));
});

it('discards a pending directory listing when reading another file in the same folder fails', async () => {
	const test = setup('; @loadLocal bin.kick drums/ browse');
	await test.rows(2);
	test.store.set('editorMode', 'edit');
	let finish!: () => void;
	test.list.mockImplementationOnce(
		() =>
			new Promise(resolve => {
				finish = () => resolve({ status: 'done', files: ['drums/kit/stale'] });
			})
	);
	test.select('Enter');
	const pending = test.list.mock.calls.at(-1)![1];
	test.list.mockResolvedValue({ status: 'reconnect' });
	// A second load can invalidate a pending listing before the directory iterator returns.
	test.read.mockResolvedValueOnce(undefined);
	test.store.projectTransactions.setDirectiveArguments([
		{
			codeBlock: test.block(),
			directive: test.block().parsedDirectives[0],
			argumentIndex: 1,
			value: 'drums/kit/second',
		},
	]);
	await vi.waitFor(() => expect(pending.aborted).toBe(true));
	finish();
	await test.rows(1);
	test.select('Enter');
	expect(test.connect).toHaveBeenCalledWith('drums');
});

it('discards a late read when a replacement project uses the same path', async () => {
	const test = setup('; @loadLocal bin.kick drums/kick.pcm', 'connect');
	await test.rows(1);
	let finish!: (value: typeof test.bytes) => void;
	test.read.mockImplementationOnce(
		() =>
			new Promise(resolve => {
				finish = resolve;
			})
	);
	test.select('Enter');
	await vi.waitFor(() => expect(test.read).toHaveBeenCalledTimes(2));
	const signal = test.read.mock.calls[1][1];
	test.replace();
	expect(signal.aborted).toBe(true);
	finish(test.bytes);
	await test.rows(1);
	expect(test.value()).toBeUndefined();
});

it('restores a long saved path when undoing a new file selection', async () => {
	const directive = `; @loadLocal bin.kick drums/kit/${'x'.repeat(70)}.pcm browse`;
	const test = setup(directive);
	await test.rows(4);
	const original = test.store.projectTransactions.capture();
	test.store.set('editorMode', 'edit');
	test.select('ArrowDown', 'Enter');
	expect(serializeToProject(test.state).notes[0].code).toContain(
		'; @loadLocal bin.kick drums/kit/Kick%20%25.pcm browse'
	);
	test.store.projectTransactions.restore(original);
	expect(serializeToProject(test.state).notes[0].code).toContain(directive);
});

it.each([
	'/absolute',
	'drums/../kick',
	'drums/%2e%2e/kick',
	'drums/%2Foutside',
	'drums/%5Coutside',
	'drums//kick',
	'drums/%',
	'drums/',
	'drums',
])('rejects invalid direct reference %s', path => {
	expect(resolveLocalSource(['bin.kick', path])).toHaveProperty('error');
});
