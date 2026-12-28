import { hasDirective, hasDirectivePath, type LazyEditorPlugin } from '@8f4e/editor-plugin-lazy-loader';
import type { MemoryWriter } from '@8f4e/editor-state-types';

const configProviderDirectives = ['config', 'loadUrl', 'loadLocal'] as const;

export function createLazyPluginRegistry({
	getProjectId,
	inputTarget,
	prefersReducedMotion,
	navigator,
	writeMemory,
	getMemory,
	getCodeBuffer,
	getAssertionSites,
	sharedAudioContext,
}: {
	getProjectId: () => string;
	inputTarget: HTMLElement;
	prefersReducedMotion: () => boolean;
	navigator: Navigator;
	writeMemory: MemoryWriter;
	getMemory: () => WebAssembly.Memory | null;
	getCodeBuffer: () => Uint8Array;
	getAssertionSites: () => import('@8f4e/language-spec').AssertionSite[] | undefined;
	sharedAudioContext?: AudioContext;
}): readonly LazyEditorPlugin[] {
	const getMemoryBytes = () => {
		const memory = getMemory();
		return memory ? new Uint8Array(memory.buffer) : undefined;
	};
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
			id: 'wave',
			scope: 'view',
			matches: directives => ['wave', 'wave2', 'wave4'].some(name => hasDirective(directives, name)),
			load: () => import('@8f4e/editor-plugin-wave').then(module => module.wavePlugin),
		},
		{
			id: 'meter',
			scope: 'view',
			matches: directives => hasDirective(directives, 'meter'),
			load: () => import('@8f4e/editor-plugin-meter').then(module => module.meterPlugin),
		},
		{
			id: 'bars',
			scope: 'view',
			matches: directives => hasDirective(directives, 'bars'),
			load: () => import('@8f4e/editor-plugin-bars').then(module => module.barsPlugin),
		},
		{
			id: 'switch',
			scope: 'view',
			matches: directives => hasDirective(directives, 'switch'),
			load: () =>
				import('@8f4e/editor-plugin-switch').then(module => module.createSwitchPlugin({ getMemory, writeMemory })),
		},
		{
			id: 'button',
			scope: 'view',
			matches: directives => hasDirective(directives, 'button'),
			load: () => import('@8f4e/editor-plugin-button').then(module => module.createButtonPlugin({ writeMemory })),
		},
		{
			id: 'piano',
			scope: 'view',
			matches: directives => hasDirective(directives, 'piano'),
			load: () => import('@8f4e/editor-plugin-piano').then(module => module.createPianoPlugin({ writeMemory })),
		},
		{
			id: 'slider',
			scope: 'view',
			matches: directives => hasDirective(directives, 'slider'),
			load: () =>
				import('@8f4e/editor-plugin-slider').then(module => module.createSliderPlugin({ getMemory, writeMemory })),
		},
		{
			id: 'hex-editor',
			scope: 'view',
			matches: directives => hasDirective(directives, 'hex'),
			load: () =>
				import('@8f4e/editor-plugin-hex-editor').then(module => module.createHexEditorPlugin({ writeMemory })),
		},
		{
			id: 'crossfade',
			scope: 'view',
			matches: directives => hasDirective(directives, 'crossfade'),
			load: () => import('@8f4e/editor-plugin-crossfade').then(module => module.createCrossfadePlugin({ writeMemory })),
		},

		{
			id: 'keyboard-memory',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'keyboard'),
			load: () =>
				import('@8f4e/editor-plugin-keyboard-memory').then(module =>
					module.createKeyboardMemoryPlugin({ inputTarget, writeMemory })
				),
		},
		{
			id: 'midi-input',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'midi'),
			load: () =>
				import('@8f4e/editor-plugin-midi-input').then(module =>
					module.createMidiInputPlugin({ navigator, getMemory, getCodeBuffer })
				),
		},
		{
			id: 'bin-config',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'bin'),
			load: () => import('@8f4e/editor-plugin-bin-config').then(module => module.binConfigPlugin),
		},
		{
			id: 'config-to-memory-binder',
			scope: 'project',
			matches: directives => hasDirective(directives, 'bind'),
			load: () =>
				import('@8f4e/editor-plugin-config-to-memory-binder').then(module =>
					module.createConfigToMemoryBinderPlugin({ getMemoryBytes })
				),
		},
		{
			id: 'url-loader',
			scope: 'project',
			matches: directives =>
				hasDirective(directives, 'loadUrl') || hasDirectivePath(directives, configProviderDirectives, 'loadUrl'),
			load: () => import('@8f4e/editor-plugin-url-loader').then(module => module.urlLoaderPlugin),
		},
		{
			id: 'local-file-loader',
			scope: 'project',
			matches: directives => hasDirective(directives, 'loadLocal'),
			load: () =>
				import('@8f4e/editor-plugin-local-file-loader').then(module =>
					module.createLocalFileLoaderPlugin({ getProjectId })
				),
		},
		{
			id: 'config-size',
			scope: 'project',
			matches: directives => hasDirective(directives, 'size'),
			load: () => import('@8f4e/editor-plugin-config-size').then(module => module.configSizePlugin),
		},

		{
			id: 'texture-runtime',
			scope: 'project',
			matches: directives =>
				hasDirectivePath(directives, configProviderDirectives, 'textureRuntime') ||
				hasDirective(directives, 'textureUpload') ||
				hasDirective(directives, 'texture'),
			load: () =>
				import('@8f4e/editor-plugin-texture-runtime').then(module =>
					module.createTextureRuntimePlugin({ getCodeBuffer, getMemory })
				),
		},
		{
			id: 'worker-runtime',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'workerRuntime'),
			load: () =>
				import('@8f4e/editor-plugin-worker-runtime').then(module =>
					module.createWorkerRuntimePlugin({ getCodeBuffer, getMemory })
				),
		},
		{
			id: 'audio-runtime',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'audioRuntime'),
			load: () =>
				import('@8f4e/editor-plugin-audio-runtime').then(module =>
					module.createAudioRuntimePlugin({ getCodeBuffer, getMemory, sharedAudioContext })
				),
		},
		{
			id: 'test-runtime',
			scope: 'project',
			matches: directives => hasDirectivePath(directives, configProviderDirectives, 'testRuntime'),
			load: () =>
				import('@8f4e/editor-plugin-test-runtime').then(module =>
					module.createTestRuntimePlugin({ getCodeBuffer, getMemory, getAssertionSites })
				),
		},
	];
}
