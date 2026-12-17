import type {
	EditorLayoutRegistry,
	EditorLoadingRegistry,
	EditorMenuRegistry,
	EventDispatcher,
	Options,
	RegisterEditorConfigProvider,
	RegisterEditorConfigSchemas,
	SetEditorConfigValue,
	State,
} from '@8f4e/editor-state-types';
import createStateManager, { type StateManager } from '@8f4e/state-manager';
import createDefaultEditorState from './defaultEditorState';
import { createConfigProviderRegistry } from './editor-config/configProviders';
import { exportFileNameSchemaContribution } from './editor-config/exportFileName';
import { createConfigSchemaRegistry } from './editor-config/registerConfigSchemas';
import registerBlockDragging from './input/blockDragging';
import registerBlockNavigation from './input/blockNavigation';
import registerEditorModeHandlers from './input/editorMode';
import { registerGapFocus } from './input/gapFocus';
import registerPointerCaretSelection from './input/pointerCaretSelection';
import registerPointerRouting from './input/pointerRouting';
import { createLayoutCoordinator } from './layout/blockLayoutCoordinator';
import { createLayoutRegistry } from './layout/layoutContributionRegistry';
import trackBlockLayout from './layout/trackBlockLayout';
import trackEntryBounds from './project/entries/trackEntryBounds';
import registerGroupNavigation from './project/groupNavigation';
import { createProjectMembership } from './project/membership';
import registerProjectLoading from './project/projectLoading';
import { createProjectTransactionService, type ProjectTransactionService } from './project/transactions';
import registerDialogHandlers from './ui-state/dialog/dialogHandlers';
import { createLoadingRegistry } from './ui-state/loadingRegistry';
import registerContextMenuHandlers from './ui-state/menu/contextMenuHandlers';
import createMenuRegistry from './ui-state/menu/menuRegistry';
import registerViewportHandlers from './viewport/panAndResize';

export type EditorStateStore = StateManager<State> & {
	menus: EditorMenuRegistry;
	layout: EditorLayoutRegistry;
	loading: EditorLoadingRegistry;
	projectTransactions: ProjectTransactionService;
	registerConfigSchemas: RegisterEditorConfigSchemas;
	registerConfigProvider: RegisterEditorConfigProvider;
	setConfigValue: SetEditorConfigValue;
};

export default function initializeEditorState(events: EventDispatcher, options: Options): EditorStateStore {
	const menus = createMenuRegistry();
	const layout = createLayoutRegistry(codeBlock =>
		events.dispatch('codeBlockLayoutContributionsChanged', { codeBlock })
	);
	const cleanups: Array<() => void> = [];

	// Create base state
	const baseState = {
		...createDefaultEditorState(options.featureFlags),
		callbacks: options.callbacks,
	};

	const store = createStateManager<State>(baseState);
	cleanups.push(store.dispose);
	const configSchemas = createConfigSchemaRegistry();
	configSchemas.register({ export: exportFileNameSchemaContribution });
	if (options.editorConfigSchemaContributions) configSchemas.register(options.editorConfigSchemaContributions);

	cleanups.push(registerDialogHandlers(store, events));
	// Menus must consume pointer events before code blocks and viewport interactions.
	cleanups.push(registerContextMenuHandlers(store, events, menus));

	cleanups.push(registerEditorModeHandlers(store, events));
	const state = store.getState();
	const configProviders = createConfigProviderRegistry(state);
	const membership = createProjectMembership(state.project.rootLevel);
	const coordinator = createLayoutCoordinator(state, events, layout, membership);
	const {
		refreshConfig,
		dispose: disposeProjectTransactions,
		...projectTransactions
	} = createProjectTransactionService(
		store,
		events,
		membership,
		coordinator,
		configSchemas.getSchemas,
		configProviders.providers
	);
	cleanups.push(disposeProjectTransactions);
	cleanups.push(registerPointerCaretSelection(store, events));
	cleanups.push(trackBlockLayout(store, events, coordinator));
	const editingStore = { ...store, projectTransactions };
	cleanups.push(registerProjectLoading(projectTransactions, events));
	cleanups.push(registerBlockDragging(editingStore, events));
	cleanups.push(registerPointerRouting(store, events));
	cleanups.push(registerGapFocus(store, events));
	cleanups.push(registerBlockNavigation(store, events));
	cleanups.push(registerViewportHandlers(store, events));
	cleanups.push(registerGroupNavigation(store, events));
	cleanups.push(trackEntryBounds(store, events));

	const dispose = () => {
		while (cleanups.length) {
			cleanups.pop()!();
		}
	};
	return {
		...editingStore,
		menus,
		layout,
		loading: createLoadingRegistry(store),
		registerConfigSchemas: contributions => configSchemas.register(contributions, refreshConfig),
		registerConfigProvider: (id, provider) => configProviders.register(id, provider, refreshConfig),
		setConfigValue: configProviders.setValue,
		dispose,
	};
}
