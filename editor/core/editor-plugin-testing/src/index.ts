import type { EditorPlugin } from '@8f4e/editor-core';
import { createHeadlessEditorServices } from '@8f4e/editor-core/testing';
import { projectCompilerResult, setGridSize } from '@8f4e/editor-state';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { GridSize, State } from '@8f4e/editor-state-types';

/** Creates real plugin services without starting the editor frame loop or loading a project. */
export function createPluginTestHarness(
	callbacks: State['callbacks'] = {},
	{ gridSize = TEST_GRID_SIZE }: { gridSize?: GridSize | null } = {}
) {
	const { context, dispatchAsync, dispose: disposeServices } = createHeadlessEditorServices({ callbacks });
	const { store, events, renderRegistry } = context;
	const state = store.getState();
	if (gridSize) setGridSize(state, events, gridSize);
	const cleanups = new Set([disposeServices]);
	let disposed = false;

	/** Installs a plugin now and returns an idempotent disposer for that installation alone. */
	function install(plugin: EditorPlugin): () => void {
		if (disposed) throw new Error('Cannot install a plugin in a disposed test harness');
		const uninstall = plugin.setup(context);
		const cleanup = () => {
			if (cleanups.delete(cleanup)) uninstall();
		};
		cleanups.add(cleanup);
		return cleanup;
	}

	/** Publishes metadata with the revision of the source that was compiled. */
	function publishCompileResult(
		result: Omit<State['compiler']['result'], 'inputRevision' | 'memoryGeneration' | 'memoryDefaultWriteVersions'>,
		inputRevision: number,
		{
			memoryGeneration = 1,
			memoryDefaultWriteVersions = {},
		}: { memoryGeneration?: number; memoryDefaultWriteVersions?: Record<number, number> } = {}
	): void {
		store.set(
			'compiler.result',
			projectCompilerResult({ ...result, memoryGeneration, memoryDefaultWriteVersions }, inputRevision)
		);
	}

	/** Uninstalls the plugins in reverse order before releasing the state and event services. */
	function dispose(): void {
		if (disposed) return;
		disposed = true;
		const errors: unknown[] = [];
		for (const cleanup of [...cleanups].reverse()) {
			try {
				cleanup();
			} catch (error) {
				errors.push(error);
			}
		}
		cleanups.clear();
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new AggregateError(errors, 'Plugin test teardown failed');
	}

	return { store, state, events, dispatchAsync, renderRegistry, install, publishCompileResult, dispose };
}
