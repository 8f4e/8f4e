import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { createCodeErrorContribution } from '@8f4e/editor-state';
import type { AssertionSite } from '@8f4e/language-spec';
import type { TestRunResult } from '@8f4e/runtime-test-runner/types';
import WorkerConstructor from '@8f4e/runtime-test-runner?worker';
import { formatTestFailures, type TestAssertionResult } from '@8f4e/test-runner';
import assertionErrors from './assertionErrors';

export function createTestRuntimePlugin({
	getCodeBuffer,
	getMemory,
	getAssertionSites,
}: {
	getCodeBuffer: () => Uint8Array;
	getMemory: () => WebAssembly.Memory | null;
	getAssertionSites: () => AssertionSite[] | undefined;
}): EditorPlugin {
	return {
		id: 'test-runtime',
		setup: ({ store, loading }) => {
			const state = store.getState();
			const diagnostics = createCodeErrorContribution(store, 'test-runtime');
			let worker: Worker | undefined;
			let runLoading: LoadingIndicatorHandle | undefined;
			function publish(result: TestRunResult | { status: 'idle' | 'running' }) {
				const completed = result.status === 'passed' || result.status === 'failed';
				const assertions: TestAssertionResult[] = completed ? result.assertions : [];
				store.set(
					'info.testRuntime',
					completed
						? {
								status: result.status,
								assertionCount: result.assertions.length,
								failureCount: result.failures.length,
							}
						: result
				);
				store.set(
					'assertionResults',
					assertions.map(({ site, passed }) => ({ site, passed }))
				);
				diagnostics.update(assertionErrors(assertions));
			}

			function stopWorker() {
				runLoading?.cancel();
				runLoading = undefined;
				worker?.terminate();
				worker = undefined;
			}

			function syncCompilation() {
				if (
					!(state.editorConfig.testRuntime as { enabled?: boolean } | undefined)?.enabled ||
					state.compiler.isCompiling
				) {
					stopWorker();
					publish({ status: 'idle' });
					return;
				}

				const memory = getMemory();
				const assertionSites = getAssertionSites();
				if (!memory || !assertionSites) {
					publish({ status: 'idle' });
					return;
				}
				stopWorker();
				runLoading = loading.add({ id: 'test-runtime', message: 'Running tests...' });
				try {
					const currentWorker = new WorkerConstructor();
					worker = currentWorker;
					publish({ status: 'running' });

					const finish = (data: TestRunResult) => {
						if (worker !== currentWorker) return;
						if (data.status === 'passed') runLoading?.done();
						else runLoading?.fail();
						stopWorker();
						publish(data);
						if (data.status === 'error') console.error('[TestRuntime]', data.error);
						else if (data.status === 'failed') console.error('[TestRuntime]', formatTestFailures(data.failures));
						else console.info(`[TestRuntime] ${data.assertions.length} assertions passed`);
					};
					currentWorker.onmessage = ({ data }: MessageEvent<TestRunResult>) => finish(data);
					currentWorker.onerror = event => finish({ status: 'error', error: event.message });
					currentWorker.postMessage({ codeBuffer: getCodeBuffer(), memory, assertionSites });
				} catch (error) {
					runLoading?.fail();
					stopWorker();
					throw error;
				}
			}

			const unregisterSchema = store.registerConfigSchemas({
				testRuntime: {
					root: 'testRuntime',
					defaults: { enabled: false },
					schema: { type: 'object', properties: { enabled: { type: 'boolean' } }, additionalProperties: false },
				},
			});
			store.subscribe('compiler.isCompiling', syncCompilation);
			store.subscribe('editorConfig.testRuntime', syncCompilation);

			syncCompilation();

			return () => {
				store.unsubscribe('compiler.isCompiling', syncCompilation);
				store.unsubscribe('editorConfig.testRuntime', syncCompilation);
				stopWorker();
				publish({ status: 'idle' });
				diagnostics.dispose();
				unregisterSchema();
			};
		},
	};
}
