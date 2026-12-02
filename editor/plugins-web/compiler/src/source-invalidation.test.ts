import { EventEmitter } from 'node:events';
import type { EditorPluginContext } from '@8f4e/editor-core';
import initState, { applyCodeBlockSourceEdits, EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSuccessMessage, FakeWorker } from './__tests__/helpers';
import { createCompilerPlugin } from './index';

const cleanups: Array<() => void> = [];

async function setup(lines: string[]) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	cleanups.push(store.dispose);
	const worker = new FakeWorker();
	const compiler = createCompilerPlugin({ createWorker: () => worker as unknown as Worker });
	cleanups.push(
		compiler.plugin.setup({
			store,
			events,
			menus: store.menus,
			layout: store.layout,
			loading: store.loading,
			renderRegistry: {} as EditorPluginContext['renderRegistry'],
		})
	);
	events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [{ type: 'module', id: 0, entry: 'main', code: ['module test', ...lines, 'moduleEnd'] }],
		},
	});
	await vi.advanceTimersByTimeAsync(500);
	expect(worker.postedMessages).toHaveLength(1);
	worker.emitMessage(createSuccessMessage(new Uint8Array([0]), new WebAssembly.Memory({ initial: 1 })));
	const state = store.getState();
	const block = state.project.rootLevel.blocks.find(block => block.blockType === 'module')!;
	return { store, events, worker, state, block };
}

describe('source edit compilation invalidation', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		while (cleanups.length) cleanups.pop()!();
		vi.useRealTimers();
	});

	it.each([
		{ name: 'inserting an ordinary comment', before: ['push 1'], after: ['; explanation', 'push 1'] },
		{ name: 'removing an ordinary comment', before: ['; explanation', 'push 1'], after: ['push 1'] },
		{ name: 'inserting a blank line', before: ['push 1'], after: ['', 'push 1'] },
		{ name: 'removing a blank line', before: ['', 'push 1'], after: ['push 1'] },
		{ name: 'adding a directive', before: ['push 1'], after: ['; @favorite', 'push 1'] },
		{ name: 'removing a directive', before: ['; @favorite', 'push 1'], after: ['push 1'] },
		{ name: 'changing a directive in place', before: ['; @pos 0 0', 'push 1'], after: ['; @pos 2 3', 'push 1'] },
		{ name: 'changing documentation in place', before: ['; @doc Old text.'], after: ['; @doc New text.'] },
		{
			name: 'changing a documentation continuation in place',
			before: ['; @doc Description.', '; - Old text.'],
			after: ['; @doc Description.', '; - New text.'],
		},
		{ name: 'replacing a comment with a directive', before: ['; explanation'], after: ['; @favorite'] },
		{ name: 'replacing a directive with a comment', before: ['; @favorite'], after: ['; explanation'] },
		{ name: 'removing an inline directive', before: ['push 1 ; @favorite'], after: ['push 1'] },
		{ name: 'changing executable source', before: ['push 1'], after: ['push 2'] },
		{ name: 'reordering instructions', before: ['push 1', 'push 2'], after: ['push 2', 'push 1'] },
		{
			name: 'shifting instructions without changing the line count',
			before: ['; explanation', 'push 1', ''],
			after: ['push 1', '; explanation', ''],
		},
		{
			name: 'changing directive continuation arguments',
			before: ['; @unknown', '; - first'],
			after: ['; @unknown', '; - second'],
		},
	])('revises and schedules compilation after $name', async ({ before, after }) => {
		const { store, worker, state, block } = await setup(before);
		const revision = state.compilerInputRevision;
		const onInputChanged = vi.fn();
		store.subscribe('compilerInputRevision', onInputChanged);
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module test', ...after, 'moduleEnd'] }]);
		expect(state.compilerInputRevision).toBe(revision + 1);
		expect(onInputChanged).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(499);
		expect(worker.postedMessages).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(worker.postedMessages).toHaveLength(2);
	});

	it('publishes in-place ordinary comment edits without revising or scheduling compilation', async () => {
		const { store, worker, state, block } = await setup(['; explanation', 'push 1', '  ; another comment']);
		const revision = state.compilerInputRevision;
		const projectRevision = state.projectChange.revision;
		const onInputChanged = vi.fn();
		const onProjectChange = vi.fn();
		store.subscribe('compilerInputRevision', onInputChanged);
		store.subscribe('projectChange', onProjectChange);
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: block, code: ['module test', '; updated explanation', 'push 1', '; updated comment', 'moduleEnd'] },
		]);
		expect(state.projectChange.revision).toBe(projectRevision + 1);
		expect(onProjectChange).toHaveBeenCalledExactlyOnceWith({
			revision: projectRevision + 1,
			kind: 'edit',
			history: 'debounced',
		});
		expect(state.compilerInputRevision).toBe(revision);
		expect(onInputChanged).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(worker.postedMessages).toHaveLength(1);
	});

	it('leaves an identical source replacement unchanged', async () => {
		const { store, worker, state, block } = await setup(['; explanation', 'push 1']);
		const revision = state.compilerInputRevision;
		const projectRevision = state.projectChange.revision;
		expect(applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: [...block.code] }])).toBe(false);
		expect(state.compilerInputRevision).toBe(revision);
		expect(state.projectChange.revision).toBe(projectRevision);
		await vi.advanceTimersByTimeAsync(1000);
		expect(worker.postedMessages).toHaveLength(1);
	});

	it('sends only compact directive references to the compiler worker on load and subsequent recompilation', async () => {
		const argument = 'a'.repeat(4096);
		const { store, worker, block } = await setup([`; @future ${argument}`, 'push 1']);
		const directive = block.code[1];
		expect(directive).toMatch(/^; @future \[long:\d+\]$/);
		expect(block.parsedDirectives[0].args).toEqual([argument]);
		expect(JSON.stringify(worker.postedMessages[0])).not.toContain(argument);
		expect(JSON.stringify(worker.postedMessages[0])).toContain(directive);
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module test', directive, 'push 2', 'moduleEnd'] }]);
		await vi.advanceTimersByTimeAsync(500);
		expect(worker.postedMessages).toHaveLength(2);
		expect(JSON.stringify(worker.postedMessages[1])).toContain(directive);
		expect(JSON.stringify(worker.postedMessages[1])).not.toContain(argument);
	});

	it('forwards newly authored long arguments as ordinary source until project reload', async () => {
		const argument = 'a'.repeat(100);
		const { store, worker, block } = await setup(['; @future short', 'push 1']);
		const directive = `; @future ${argument}`;
		applyCodeBlockSourceEdits(store, [{ codeBlock: block, code: ['module test', directive, 'push 1', 'moduleEnd'] }]);
		await vi.advanceTimersByTimeAsync(500);
		expect(worker.postedMessages).toHaveLength(2);
		expect(JSON.stringify(worker.postedMessages[1])).toContain(directive);
	});
});
