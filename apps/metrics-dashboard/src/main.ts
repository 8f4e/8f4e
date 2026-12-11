import { createDashboardController, type DashboardTab } from './dashboardController';
import { bundlesMarkup, createBundleReport, type SizeMetric } from './reports/bundles';
import { bytecodeMarkup, createBytecodeReport } from './reports/bytecode';
import { coverageMarkup, createCoverageReport, isCoverageDashboardTab } from './reports/compiler-coverage';
import type { CoverageMeasurementMode } from './reports/coverage-series';
import { createTsdocReport, tsdocMarkup } from './reports/tsdoc';
import { debounce, escapeHtml, requireElement } from './shared/dom';
import './styles.css';

const app = requireElement<HTMLDivElement>('#app');
app.innerHTML = `
	<header class="app-header">
		<div>
			<h1>Metrics Dashboard</h1>
			<p id="last-updated"></p>
		</div>
		<div class="controls" aria-label="Dashboard controls">
			<div class="segmented" role="tablist" aria-label="Metric view">
				<button type="button" class="segment is-active" data-tab="bundles">Bundles</button>
				<button type="button" class="segment" data-tab="bytecode">Bytecode</button>
				<button type="button" class="segment" data-tab="tsdoc">TSDoc</button>
				<button type="button" class="segment" data-tab="ranges">Ranges</button>
				<button type="button" class="segment" data-tab="functionEntries">Function Entries</button>
				<button type="button" class="segment" data-tab="coveredFunctions">Covered Functions</button>
			</div>
			<div class="segmented" id="metric-control" role="group" aria-label="Size metric">
				<button type="button" class="segment is-active" data-metric="gzip">Gzip</button>
				<button type="button" class="segment" data-metric="raw">Raw</button>
			</div>
			<div class="segmented" id="coverage-mode-control" role="group" aria-label="Compiler measurement series" hidden>
				<button type="button" class="segment" data-coverage-mode="jitless">Deterministic (JIT off)</button>
				<button type="button" class="segment" data-coverage-mode="legacy">Historical (JIT on)</button>
			</div>
			<select class="runtime-select" id="coverage-runtime-control" aria-label="Deterministic runtime version" hidden></select>
		</div>
	</header>
	<main>
		<div id="report-status" hidden></div>
		${bundlesMarkup}
		${bytecodeMarkup}
		${tsdocMarkup}
		${coverageMarkup}
	</main>
`;

const lastUpdated = requireElement<HTMLParagraphElement>('#last-updated');
const reportStatus = requireElement<HTMLDivElement>('#report-status');
const bundles = createBundleReport(lastUpdated);
const bytecode = createBytecodeReport(lastUpdated);
const tsdoc = createTsdocReport(lastUpdated);
const coverage = createCoverageReport(lastUpdated);

const metricControl = requireElement<HTMLDivElement>('#metric-control');
const coverageModeControl = requireElement<HTMLDivElement>('#coverage-mode-control');
const coverageRuntimeControl = requireElement<HTMLSelectElement>('#coverage-runtime-control');
const tabButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
const metricButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-metric]')];
const coverageModeButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-coverage-mode]')];

const controller = createDashboardController(
	{
		bundles: () => bundles.load(),
		bytecode: () => bytecode.load(),
		tsdoc: () => tsdoc.load(),
		coverage: () => coverage.load(),
	},
	{
		onCoverageReady: () => {
			controller.state.coverageMode = coverage.preferredMode();
			const runtimes = coverage.runtimeOptions();
			coverageRuntimeControl.replaceChildren(...runtimes.map(runtime => new Option(runtime.label, runtime.key)));
			controller.state.coverageRuntime = runtimes[0]?.key;
		},
		onRender: (state, activeStatus) => {
			const isReady = activeStatus.state === 'ready';
			bundles.view.hidden = !isReady || state.tab !== 'bundles';
			bytecode.view.hidden = !isReady || state.tab !== 'bytecode';
			tsdoc.view.hidden = !isReady || state.tab !== 'tsdoc';
			coverage.view.hidden = !isReady || !isCoverageDashboardTab(state.tab);
			metricControl.hidden = state.tab !== 'bundles';
			coverageModeControl.hidden = !isCoverageDashboardTab(state.tab);
			coverageRuntimeControl.hidden =
				!isCoverageDashboardTab(state.tab) ||
				state.coverageMode !== 'jitless' ||
				coverageRuntimeControl.options.length < 2;

			for (const button of tabButtons) {
				button.classList.toggle('is-active', button.dataset.tab === state.tab);
			}

			for (const button of metricButtons) {
				button.classList.toggle('is-active', button.dataset.metric === state.metric);
			}
			for (const button of coverageModeButtons) {
				const active = button.dataset.coverageMode === state.coverageMode;
				button.classList.toggle('is-active', active);
				button.setAttribute('aria-pressed', String(active));
			}

			if (activeStatus.state === 'loading') {
				lastUpdated.textContent = 'Loading...';
				reportStatus.hidden = false;
				reportStatus.innerHTML = `<div class="empty-table">Loading report...</div>`;
				return;
			}

			if (activeStatus.state === 'error') {
				lastUpdated.textContent = 'Failed to load report';
				reportStatus.hidden = false;
				reportStatus.innerHTML = `<div class="error-state"><p>${escapeHtml(activeStatus.message)}</p></div>`;
				return;
			}

			reportStatus.hidden = true;
			reportStatus.innerHTML = '';

			if (state.tab === 'bytecode') {
				bytecode.render();
			} else if (state.tab === 'tsdoc') {
				tsdoc.render();
			} else if (isCoverageDashboardTab(state.tab)) {
				coverage.render(state.tab, state.coverageMode, state.coverageRuntime);
			} else {
				bundles.render(state.metric);
			}
		},
	}
);

for (const button of tabButtons) {
	button.addEventListener('click', () => {
		controller.setTab(button.dataset.tab as DashboardTab);
	});
}

for (const button of metricButtons) {
	button.addEventListener('click', () => {
		controller.setMetric(button.dataset.metric as SizeMetric);
	});
}

for (const button of coverageModeButtons) {
	button.addEventListener('click', () => {
		controller.setCoverageMode(button.dataset.coverageMode as CoverageMeasurementMode);
	});
}

coverageRuntimeControl.addEventListener('change', () => {
	controller.setCoverageRuntime(coverageRuntimeControl.value);
});

window.addEventListener('resize', debounce(controller.render, 100));

void controller.start();
