import type { FeatureFlagsConfig, ProjectChange, ProjectLevel } from '@8f4e/editor-state-types';
import { createViewport } from '@8f4e/editor-state-viewport';
import { createProjectId } from './project/createProjectId';

export default function createDefaultEditorState(featureFlags: FeatureFlagsConfig = {}) {
	const rootLevel: ProjectLevel = { entries: [], path: '', blocks: [] };

	return {
		compilerInputRevision: 0,
		projectChange: { revision: 0, kind: 'replace' } satisfies ProjectChange,
		compiler: {
			isCompiling: false,
			result: {
				inputRevision: null,
				memoryGeneration: null,
				compiledModules: {},
				memoryPlan: {
					modules: {},
					moduleList: [],
				},
				memoryDefaultsByModuleId: {},
				projectMemoryExposuresByGroupPath: {},
				projectEntryExposuresByGroupPath: {},
			},
		},
		project: {
			id: createProjectId(),
			rootLevel,
			longDirectiveArguments: new Map<string, string>(),
			activeLevel: rootLevel,
			entryBounds: [],
			nextCodeBlockCreationIndex: 0,
		},
		contextMenu: {
			items: [],
			open: false,
			x: 0,
			y: 0,
			menuStack: [],
		},
		info: {},
		featureFlags: {
			contextMenu: true,
			canvasOverlays: true,
			...featureFlags,
		},
		editorMode: 'view' as const,
		editorConfig: {},
		editorConfigSources: { global: {}, byGroupPath: {} },
		appearance: {},
		envConstantContributions: {},
		codeErrors: {},
		loadingIndicators: [],
		console: {
			logs: [],
			maxLogs: 100,
		},
		assertionResults: [],
		dialogStack: [],
		gridSizeReady: false,
		viewport: createViewport({
			x: 0,
			y: 0,
			width: 0,
			height: 0,
			vGrid: 0,
			hGrid: 0,
		}),
	};
}
