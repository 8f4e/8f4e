import { describe, expect, it, vi } from 'vitest';
import { createDashboardController, type DashboardState, type ReportStatus } from './dashboardController';

function createDeferred<T = void>() {
	let resolve!: (value: T | PromiseLike<T>) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('createDashboardController', () => {
	it('renders bundles as soon as bundles resolves while secondary reports are still pending', async () => {
		const bundles = createDeferred();
		const bytecode = createDeferred();
		const tsdoc = createDeferred();
		const coverage = createDeferred();

		const renders: Array<{ tab: DashboardState['tab']; status: ReportStatus }> = [];
		const controller = createDashboardController(
			{
				bundles: () => bundles.promise,
				bytecode: () => bytecode.promise,
				tsdoc: () => tsdoc.promise,
				coverage: () => coverage.promise,
			},
			{
				onRender: (state, status) => {
					renders.push({ tab: state.tab, status });
				},
			}
		);

		const loadDone = controller.start();
		expect(renders).toEqual([{ tab: 'bundles', status: { state: 'loading' } }]);

		bundles.resolve();
		await Promise.resolve();
		await Promise.resolve();

		expect(renders.at(-1)).toEqual({ tab: 'bundles', status: { state: 'ready' } });

		// Secondary report finishing in the background must not re-render or overwrite bundles
		const countBeforeSecondary = renders.length;
		bytecode.resolve();
		tsdoc.reject(new Error('tsdoc failed'));
		await Promise.resolve();
		await Promise.resolve();

		expect(renders).toHaveLength(countBeforeSecondary);
		expect(controller.state.tab).toBe('bundles');

		// Switching to failed tab shows its error without affecting other tabs
		controller.setTab('tsdoc');
		expect(renders.at(-1)).toEqual({ tab: 'tsdoc', status: { state: 'error', message: 'tsdoc failed' } });

		controller.setTab('bytecode');
		expect(renders.at(-1)).toEqual({ tab: 'bytecode', status: { state: 'ready' } });

		coverage.resolve();
		await loadDone;
	});

	it('initializes coverage options once when coverage loads and shares them across all coverage tabs', async () => {
		const bundles = createDeferred();
		const bytecode = createDeferred();
		const tsdoc = createDeferred();
		const coverage = createDeferred();

		const onCoverageReady = vi.fn();
		const renders: Array<{ tab: DashboardState['tab']; status: ReportStatus }> = [];

		const controller = createDashboardController(
			{
				bundles: () => bundles.promise,
				bytecode: () => bytecode.promise,
				tsdoc: () => tsdoc.promise,
				coverage: () => coverage.promise,
			},
			{
				onCoverageReady: () => {
					onCoverageReady();
					controller.state.coverageMode = 'jitless';
					controller.state.coverageRuntime = 'node-22';
				},
				onRender: (state, status) => {
					renders.push({ tab: state.tab, status });
				},
			}
		);

		const loadDone = controller.start();

		// Switch to ranges mid-load; bundles finishing must not switch tab back
		controller.setTab('ranges');
		bundles.resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(controller.state.tab).toBe('ranges');
		expect(renders.at(-1)).toEqual({ tab: 'ranges', status: { state: 'loading' } });

		coverage.resolve();
		await Promise.resolve();
		await Promise.resolve();

		expect(onCoverageReady).toHaveBeenCalledTimes(1);
		expect(controller.state.coverageMode).toBe('jitless');
		expect(controller.state.coverageRuntime).toBe('node-22');
		expect(renders.at(-1)).toEqual({ tab: 'ranges', status: { state: 'ready' } });

		controller.setTab('functionEntries');
		expect(renders.at(-1)).toEqual({ tab: 'functionEntries', status: { state: 'ready' } });

		controller.setTab('coveredFunctions');
		expect(renders.at(-1)).toEqual({ tab: 'coveredFunctions', status: { state: 'ready' } });

		bytecode.resolve();
		tsdoc.resolve();
		await loadDone;
	});
});
