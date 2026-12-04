import type { createCompilerPlugin } from '@8f4e/editor-plugin-compiler';
import { hasDirective, hasDirectivePath, type LazyEditorPlugin } from '@8f4e/editor-plugin-lazy-loader';

export function createLazyPluginRegistry({
	prefersReducedMotion,
	writeMemory,
	getMemory,
	getCodeBuffer,
}: {
	prefersReducedMotion: () => boolean;
	writeMemory: ReturnType<typeof createCompilerPlugin>['writeMemory'];
	getMemory: () => WebAssembly.Memory | null;
	getCodeBuffer: () => Uint8Array;
}): readonly LazyEditorPlugin[] {
	return [
		{
			id: 'watch',
			scope: 'view',
			matches: directives => ['watch', 'w'].some(name => hasDirective(directives, name)),
			load: () =>
				import('@8f4e/editor-plugin-watch').then(module => module.createWatchPlugin({ prefersReducedMotion })),
		},
		{
			id: 'stack',
			scope: 'view',
			matches: directives => ['stack', 's'].some(name => hasDirective(directives, name)),
			load: () =>
				import('@8f4e/editor-plugin-stack').then(module => module.createStackPlugin({ prefersReducedMotion })),
		},
		{
			id: 'plot',
			scope: 'view',
			matches: directives => hasDirective(directives, 'plot'),
			load: () => import('@8f4e/editor-plugin-plot').then(module => module.plotPlugin),
		},
		{
			id: 'scope',
			scope: 'view',
			matches: directives => hasDirective(directives, 'scope'),
			load: () => import('@8f4e/editor-plugin-scope').then(module => module.createScopePlugin({ getMemory })),
		},
		{
			id: 'slider',
			scope: 'view',
			matches: directives => hasDirective(directives, 'slider'),
			load: () =>
				import('@8f4e/editor-plugin-slider').then(module => module.createSliderPlugin({ getMemory, writeMemory })),
		},
		{
			id: 'worker-runtime',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, ['config'], 'workerRuntime'),
			load: () =>
				import('@8f4e/editor-plugin-worker-runtime').then(module =>
					module.createWorkerRuntimePlugin({ getCodeBuffer, getMemory })
				),
		},
	];
}
