import type { SizeMetric } from './reports/bundles';
import { type CoverageDashboardTab, isCoverageDashboardTab } from './reports/compiler-coverage';
import type { CoverageMeasurementMode } from './reports/coverage-series';
import { getErrorMessage } from './shared/dom';

export type DashboardTab = 'bundles' | 'bytecode' | 'tsdoc' | CoverageDashboardTab;
export type ReportKey = 'bundles' | 'bytecode' | 'tsdoc' | 'coverage';
export type ReportStatus = { state: 'loading' } | { state: 'ready' } | { state: 'error'; message: string };

export interface DashboardState {
	tab: DashboardTab;
	metric: SizeMetric;
	coverageMode: CoverageMeasurementMode;
	coverageRuntime: string | undefined;
}

export interface DashboardReportLoaders {
	bundles: () => Promise<void>;
	bytecode: () => Promise<void>;
	tsdoc: () => Promise<void>;
	coverage: () => Promise<void>;
}

export interface DashboardControllerHooks {
	onCoverageReady?: () => void;
	onRender: (state: Readonly<DashboardState>, activeStatus: ReportStatus) => void;
}

export function getReportKeyForTab(tab: DashboardTab): ReportKey {
	return isCoverageDashboardTab(tab) ? 'coverage' : tab;
}

export function createDashboardController(loaders: DashboardReportLoaders, hooks: DashboardControllerHooks) {
	const state: DashboardState = {
		tab: 'bundles',
		metric: 'gzip',
		coverageMode: 'legacy',
		coverageRuntime: undefined,
	};

	const statuses: Record<ReportKey, ReportStatus> = {
		bundles: { state: 'loading' },
		bytecode: { state: 'loading' },
		tsdoc: { state: 'loading' },
		coverage: { state: 'loading' },
	};

	function render() {
		const activeReport = getReportKeyForTab(state.tab);
		hooks.onRender(state, statuses[activeReport]);
	}

	function start(): Promise<void> {
		const reportKeys: ReportKey[] = ['bundles', 'bytecode', 'tsdoc', 'coverage'];
		render();

		const tasks = reportKeys.map(reportKey =>
			loaders[reportKey]().then(
				() => {
					statuses[reportKey] = { state: 'ready' };
					if (reportKey === 'coverage') {
						hooks.onCoverageReady?.();
					}
					if (getReportKeyForTab(state.tab) === reportKey) {
						render();
					}
				},
				(error: unknown) => {
					statuses[reportKey] = { state: 'error', message: getErrorMessage(error) };
					if (getReportKeyForTab(state.tab) === reportKey) {
						render();
					}
				}
			)
		);

		return Promise.all(tasks).then(() => undefined);
	}

	return {
		state,
		statuses,
		start,
		render,
		setTab(tab: DashboardTab) {
			state.tab = tab;
			render();
		},
		setMetric(metric: SizeMetric) {
			state.metric = metric;
			render();
		},
		setCoverageMode(mode: CoverageMeasurementMode) {
			state.coverageMode = mode;
			render();
		},
		setCoverageRuntime(runtime: string | undefined) {
			state.coverageRuntime = runtime;
			render();
		},
	};
}
