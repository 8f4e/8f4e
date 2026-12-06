import { serializeDiagnostic } from '@8f4e/compiler-diagnostics';
import type { EditorPluginContext, LoadingIndicatorHandle } from '@8f4e/editor-core';
import {
	createCodeErrorContribution,
	logMessage,
	projectCompilerResult,
	serializeProjectLevel,
} from '@8f4e/editor-state';
import type { CompilerDiagnostic } from '@8f4e/language-spec';
import { WASM_MEMORY_PAGE_SIZE } from '@8f4e/language-spec';
import { hasTestEntry } from '@8f4e/test-runner';
import type { CompilerService } from './compiler-service';
import debounceTrailing from './debounce-trailing';
import { diagnosticToCodeError } from './diagnostic-presentation';
import {
	compilerEditorConfigSchemaContribution,
	getCompilerOptimizationOptions,
	getRecompileDebounceDelay,
	recompileDebounceSchemaContribution,
} from './editor-config';

export interface CompilerDiagnostics {
	readonly inputRevision: number;
	readonly completedRevision: number | null;
	readonly status: 'pending' | 'compiling' | 'ready' | 'disposed';
	readonly compilationErrors: readonly CompilerDiagnostic[];
}

export default function installCompilation(
	{
		store,
		events,
		loading,
	}: Pick<EditorPluginContext, 'events' | 'loading'> & {
		store: Pick<
			EditorPluginContext['store'],
			'getState' | 'set' | 'subscribe' | 'unsubscribe' | 'registerConfigSchemas'
		>;
	},
	compileCode: CompilerService['compileCode']
) {
	const unregisterConfigSchemas = store.registerConfigSchemas({
		compiler: compilerEditorConfigSchemaContribution,
		compilerDebounce: recompileDebounceSchemaContribution,
	});
	const state = store.getState();
	const diagnostics = createCodeErrorContribution(store, 'compiler');
	diagnostics.update([]);
	let disposed = false;
	let compiling = false;
	let compileQueued = false;
	let completedRevision: number | null = null;
	const noErrors: readonly CompilerDiagnostic[] = [];
	let compilationErrors = noErrors;
	let compilationLoading: LoadingIndicatorHandle | undefined;

	const scheduleRecompile = debounceTrailing(compileProject, () => getRecompileDebounceDelay(state.editorConfig));

	async function compileProject(): Promise<void> {
		if (disposed) {
			return;
		}
		// The worker updates shared memory and caches; never overlap its compilation requests.
		if (compiling) {
			compileQueued = true;
			return;
		}
		compiling = true;
		const indicator = loading.add({ id: 'compiler', message: 'Compiling...' });
		compilationLoading = indicator;

		diagnostics.update([]);
		compilationErrors = noErrors;

		const revision = state.compilerInputRevision;
		const isCurrent = () => !disposed && revision === state.compilerInputRevision;
		const compilationStart = performance.now();

		store.set('compiler.isCompiling', true);

		try {
			const project = serializeProjectLevel(state.project.rootLevel);
			const compilerOptions = {
				startingMemoryAllocationUnitAddress: 0,
				includeStackAnalysis: true,
				enableAssertions: hasTestEntry(project),
				...getCompilerOptimizationOptions(state.editorConfig),
			};
			const result = await compileCode(project, compilerOptions, isCurrent);
			if (!isCurrent()) {
				return;
			}
			const compilationTimeMs = performance.now() - compilationStart;
			const memoryUsagePercent =
				result.allocatedMemoryBytes === 0
					? 0
					: Math.round((result.requiredMemoryBytes / result.allocatedMemoryBytes) * 100);
			const memoryReinitialized = result.memoryGeneration !== state.compiler.result.memoryGeneration;

			// Publish rendering artifacts before metadata subscriptions or runtimes can react.
			events.dispatch('compilationSucceeded', { memoryRef: result.memoryRef });
			store.set('compiler.result', projectCompilerResult(result, revision));
			// Let metadata subscribers load memory before runtimes resume.
			store.set('compiler.isCompiling', false);
			store.set('info.compiler', {
				compilationTimeMs,
				wasmByteCodeBytes: result.codeBuffer.byteLength,
				requiredMemoryBytes: result.requiredMemoryBytes,
				allocatedMemoryBytes: result.allocatedMemoryBytes,
				allocatedPages: result.allocatedMemoryBytes / WASM_MEMORY_PAGE_SIZE,
				memoryUsagePercent,
				astCacheHits: result.astCacheStats.hits,
				astCacheMisses: result.astCacheStats.misses,
				memoryReinitialized,
			});
			diagnostics.update([]);
			completedRevision = revision;

			if (memoryReinitialized) {
				logMessage(state, 'WASM Memory instance was (re)created', 'Compiler');
				logMessage(state, 'Memory was (re)initialized', 'Compiler');
			}

			logMessage(state, 'Compilation succeeded in ' + compilationTimeMs.toFixed(2) + 'ms', 'Compiler');
			console.log('[Compiler] Compilation succeeded with config:', compilerOptions);
			indicator.done();
		} catch (error) {
			if (!isCurrent()) {
				return;
			}

			logMessage(state, 'Compilation failed', 'Compiler');
			indicator.fail();

			store.set('compiler.isCompiling', false);
			const diagnostic = serializeDiagnostic(error, 'compilation');
			compilationErrors = [diagnostic];
			diagnostics.update([diagnosticToCodeError(diagnostic)]);
			completedRevision = revision;
		} finally {
			indicator.cancel();
			compilationLoading = undefined;
			compiling = false;
			if (compileQueued && !disposed) {
				compileQueued = false;
				void compileProject();
			}
		}
	}

	function onInputChanged(): void {
		if (disposed) return;
		compilationLoading?.cancel();
		compileQueued = false;
		scheduleRecompile();
	}

	store.subscribe('compilerInputRevision', onInputChanged);

	const dispose = () => {
		if (disposed) return;
		disposed = true;
		compilationErrors = noErrors;
		compilationLoading?.cancel();
		compilationLoading = undefined;
		scheduleRecompile.cancel();
		store.unsubscribe('compilerInputRevision', onInputChanged);
		store.set('info.compiler', undefined);
		unregisterConfigSchemas();
		diagnostics.dispose();
	};
	const getDiagnostics = (): CompilerDiagnostics => ({
		inputRevision: state.compilerInputRevision,
		completedRevision,
		status: disposed
			? 'disposed'
			: compiling
				? 'compiling'
				: completedRevision === state.compilerInputRevision
					? 'ready'
					: 'pending',
		compilationErrors: !disposed && completedRevision === state.compilerInputRevision ? compilationErrors : noErrors,
	});
	return { dispose, getDiagnostics };
}
