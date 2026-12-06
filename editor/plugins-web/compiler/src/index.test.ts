import { EventEmitter } from 'node:events';
import type { EditorPluginContext, ProgramArtifacts } from '@8f4e/editor-core';
import initState, { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createSuccessMessage, FakeWorker } from './__tests__/helpers';
import { type CompilerDiagnostics, createCompilerPlugin } from './index';

const disposers: Array<() => void> = [];

function setup() {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	events.dispatch('enterEditMode');
	const worker = new FakeWorker();
	const createWorker = vi.fn(() => worker as unknown as Worker);
	const compiler = createCompilerPlugin({ createWorker });
	const dispose = compiler.plugin.setup({
		store,
		events,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
		renderRegistry: {} as EditorPluginContext['renderRegistry'],
	});
	disposers.push(() => {
		dispose();
		store.dispose();
	});
	const accepted = vi.fn();
	events.on('compilationSucceeded', accepted);
	return { compiler, store, events, worker, createWorker, dispose, accepted };
}

async function startCompilation(test: ReturnType<typeof setup>) {
	test.events.dispatch('loadProject', {
		project: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [{ type: 'module', id: 1, entry: 'main', code: ['module main', 'moduleEnd'] }],
		},
	});
	await vi.advanceTimersByTimeAsync(500);
}

describe('compiler plugin', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		while (disposers.length) disposers.pop()!();
		vi.useRealTimers();
	});

	it('returns stable handles before installation and creates its worker only for compilation', async () => {
		const test = setup();
		expect(test.createWorker).not.toHaveBeenCalled();
		expect(test.compiler.getMemory()).toBeNull();
		expect(test.compiler.getCodeBuffer()).toHaveLength(0);
		expect(test.compiler.getAssertionSites()).toBeUndefined();
		expect(test.store.getState().info.compiler).toBeUndefined();
		test.compiler.writeMemory({ byteAddress: 0, valueType: 'int32' }, 42);
		await startCompilation(test);
		expect(test.store.getState().info.compiler).toBeUndefined();
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'compiler', message: 'Compiling...', status: 'loading' },
		]);
		expect(test.createWorker).toHaveBeenCalledOnce();
		expect(test.worker.postedMessages).toContainEqual(
			expect.objectContaining({
				type: 'compile',
				payload: expect.objectContaining({
					project: expect.objectContaining({
						execution: [expect.objectContaining({ type: 'module', code: ['module main', 'moduleEnd'] })],
					}),
				}),
			})
		);
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([1, 2]), new WebAssembly.Memory({ initial: 1 })));
		await vi.advanceTimersByTimeAsync(0);
		expect(test.store.getState().info.compiler).toMatchObject({ wasmByteCodeBytes: 2, allocatedMemoryBytes: 65536 });
	});

	it('publishes current handles and rendering artifacts before memory consumers and runtimes react', async () => {
		const test = setup();
		await startCompilation(test);
		const memory = new WebAssembly.Memory({ initial: 1 });
		const codeBuffer = new Uint8Array([1, 2]);
		const order: string[] = [];
		test.events.on('compilationSucceeded', (result: ProgramArtifacts) => {
			expect(test.compiler.getMemory()).toBe(result.memoryRef);
			expect(test.compiler.getCodeBuffer()).toBe(codeBuffer);
			order.push('rendering');
		});
		test.store.subscribe('compiler.isCompiling', () => {
			if (!test.store.getState().compiler.isCompiling) order.push('runtime');
		});
		test.store.subscribe('compiler.result.memoryPlan', () => {
			expect(test.compiler.getMemory()).toBe(memory);
			expect(test.store.getState().compiler.isCompiling).toBe(true);
			test.compiler.writeMemory({ byteAddress: 4, valueType: 'int32' }, 42);
			order.push('memory');
		});
		test.worker.emitMessage(createSuccessMessage(codeBuffer, memory));
		await vi.advanceTimersByTimeAsync(0);
		expect(order).toEqual(['rendering', 'memory', 'runtime']);
		expect(test.store.getState().loadingIndicators).toMatchObject([
			{ id: 'compiler', status: 'done', finishedAt: expect.any(Number) },
		]);
		expect(new Int32Array(memory.buffer)[1]).toBe(42);
		expect(test.store.getState().info.compiler).toMatchObject({ wasmByteCodeBytes: 2 });
		expect(test.store.getState().compiler.isCompiling).toBe(false);
	});

	it('reports which input produced diagnostics and does not present old errors as current during debounce', async () => {
		const test = setup();
		await startCompilation(test);
		expect(test.compiler.getDiagnostics()).toMatchObject({ status: 'compiling', completedRevision: null });
		test.worker.emitMessage({
			type: 'compilationError',
			compilationId: 0,
			payload: {
				kind: 'source',
				domain: 'syntax',
				code: 1,
				message: 'Invalid source',
				location: { kind: 'document', lineNumber: 1 },
			},
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		expect(test.store.getState().loadingIndicators).toMatchObject([{ id: 'compiler', status: 'failed' }]);
		expect(test.store.getState().info.compiler).toBeUndefined();
		const current = test.compiler.getDiagnostics()!;
		expect(current.status).toBe('ready');
		expect(current.completedRevision).toBe(current.inputRevision);
		expect(current.compilationErrors[0].message).toBe('Invalid source');
		expect(test.compiler.getDiagnostics()!.compilationErrors).toBe(current.compilationErrors);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		expect(test.compiler.getDiagnostics()).toMatchObject({ status: 'pending', compilationErrors: [] });
		await vi.advanceTimersByTimeAsync(500);
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([1]), new WebAssembly.Memory({ initial: 1 }), 1));
		await vi.advanceTimersByTimeAsync(0);
		expect(test.compiler.getDiagnostics()).toMatchObject({ status: 'ready', compilationErrors: [] });
		test.dispose();
		expect(test.compiler.getDiagnostics()).toMatchObject({ status: 'disposed', compilationErrors: [] });
		expect(current.compilationErrors[0].message).toBe('Invalid source');
	});

	it('exposes immutable diagnostic records and revision metadata', () => {
		const check = (result: CompilerDiagnostics) => {
			// @ts-expect-error The result status is readonly.
			result.status = 'disposed';
			// @ts-expect-error The published list cannot be changed.
			result.compilationErrors.pop();
			// @ts-expect-error The diagnostics in the list are immutable.
			result.compilationErrors[0].message = 'changed';
		};
		expectTypeOf(check).toBeFunction();
	});

	it('rejects an obsolete result even while the next compilation is still being debounced', async () => {
		const test = setup();
		await startCompilation(test);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		test.worker.emitMessage(
			createSuccessMessage(new Uint8Array([1]), new WebAssembly.Memory({ initial: 1 }), 0, {
				memoryGeneration: 2,
			})
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(test.compiler.getMemory()).toBeNull();
		expect(test.compiler.getCodeBuffer()).toHaveLength(0);
		expect(test.compiler.getAssertionSites()).toBeUndefined();
		expect(test.accepted).not.toHaveBeenCalled();
		expect(test.store.getState().compiler.result).toMatchObject({
			inputRevision: null,
			memoryGeneration: null,
		});
		expect(test.store.getState().info.compiler).toBeUndefined();
		expect(test.store.getState().compiler.isCompiling).toBe(true);
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		await vi.advanceTimersByTimeAsync(500);
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject([
			{ id: 'compiler', message: 'Compiling...', status: 'loading' },
		]);
		const memory = new WebAssembly.Memory({ initial: 1 });
		test.worker.emitMessage(
			createSuccessMessage(new Uint8Array([2]), memory, 1, {
				memoryGeneration: 2,
			})
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(test.compiler.getMemory()).toBe(memory);
		expect(test.accepted).toHaveBeenCalledOnce();
		expect(test.store.getState().compiler.result).toMatchObject({
			inputRevision: test.store.getState().compilerInputRevision,
			memoryGeneration: 2,
		});
		expect(test.store.getState().compiler.isCompiling).toBe(false);
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
	});

	it('accepts a memory generation recreated by a superseded compilation when the next compilation reuses it', async () => {
		const test = setup();
		await startCompilation(test);
		const firstMemory = new WebAssembly.Memory({ initial: 1 });
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([1]), firstMemory));
		await vi.advanceTimersByTimeAsync(0);
		const previousResult = test.store.getState().compiler.result;
		expect(previousResult.memoryGeneration).toBe(1);
		expect(test.store.getState().info.compiler?.memoryReinitialized).toBe(true);

		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		await vi.advanceTimersByTimeAsync(500);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		const newMemory = new WebAssembly.Memory({ initial: 1 });
		const superseded = createSuccessMessage(new Uint8Array([2]), newMemory, 1, { memoryGeneration: 2 });
		test.worker.emitMessage(superseded);
		await vi.advanceTimersByTimeAsync(0);
		expect(test.store.getState().compiler.result).toBe(previousResult);
		expect(test.compiler.getMemory()).toBe(firstMemory);

		await vi.advanceTimersByTimeAsync(500);
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([3]), newMemory, 2, { memoryGeneration: 2 }));
		await vi.advanceTimersByTimeAsync(0);
		expect(test.store.getState().compiler.result).toMatchObject({
			inputRevision: test.store.getState().compilerInputRevision,
			memoryGeneration: 2,
		});
		expect(test.compiler.getMemory()).toBe(newMemory);
		expect(test.accepted).toHaveBeenCalledTimes(2);
		expect(test.store.getState().info.compiler?.memoryReinitialized).toBe(true);
		expect(test.store.getState().compiler.isCompiling).toBe(false);
	});

	it.each(['success', 'compilationError'])(
		'waits for an obsolete %s before starting the latest queued compilation',
		async type => {
			const test = setup();
			await startCompilation(test);
			test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
			await vi.advanceTimersByTimeAsync(500);
			test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
			await vi.advanceTimersByTimeAsync(500);
			expect(test.worker.postedMessages).toHaveLength(1);
			test.worker.emitMessage(
				type === 'success'
					? createSuccessMessage(new Uint8Array([1]), new WebAssembly.Memory({ initial: 1 }))
					: {
							type,
							compilationId: 0,
							payload: {
								kind: 'source',
								domain: 'syntax',
								code: 1,
								message: 'Obsolete failure',
								location: { kind: 'document', lineNumber: 1 },
							},
						}
			);
			await vi.advanceTimersByTimeAsync(0);
			expect(test.worker.postedMessages).toHaveLength(2);
			expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toMatchObject(
				[{ id: 'compiler', message: 'Compiling...', status: 'loading' }]
			);
			expect(test.accepted).not.toHaveBeenCalled();
			expect(test.store.getState().codeErrors.compiler).toEqual([]);
			const memory = new WebAssembly.Memory({ initial: 1 });
			test.worker.emitMessage(createSuccessMessage(new Uint8Array([2]), memory, 1));
			await vi.advanceTimersByTimeAsync(0);
			expect(test.compiler.getMemory()).toBe(memory);
			expect(test.compiler.getCodeBuffer()).toEqual(new Uint8Array([2]));
			expect(test.accepted).toHaveBeenCalledOnce();
			expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		}
	);

	it('respects the latest debounce interval when an earlier compilation was already queued', async () => {
		const test = setup();
		await startCompilation(test);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		await vi.advanceTimersByTimeAsync(500);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([1]), new WebAssembly.Memory({ initial: 1 })));
		await vi.advanceTimersByTimeAsync(499);
		expect(test.worker.postedMessages).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(test.worker.postedMessages).toHaveLength(2);
	});

	it('cancels scheduled work and rejects pending worker requests without publishing after disposal', async () => {
		const test = setup();
		await startCompilation(test);
		test.store.set('compilerInputRevision', test.store.getState().compilerInputRevision + 1);
		test.dispose();
		expect(test.store.getState().loadingIndicators.filter(indicator => indicator.status === 'loading')).toEqual([]);
		const set = vi.spyOn(test.store, 'set');
		const revision = test.store.getState().compilerInputRevision + 1;
		test.store.set('compilerInputRevision', revision);
		test.worker.emitMessage(createSuccessMessage(new Uint8Array([1]), new WebAssembly.Memory({ initial: 1 })));
		await vi.advanceTimersByTimeAsync(1000);
		expect(test.worker.terminate).toHaveBeenCalledOnce();
		expect(test.worker.postedMessages).toHaveLength(1);
		expect(test.accepted).not.toHaveBeenCalled();
		expect(set).toHaveBeenCalledExactlyOnceWith('compilerInputRevision', revision);
	});
});
