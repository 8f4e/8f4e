import initializeEditorState from '@8f4e/editor-state';
import type { EventDispatcher, Options } from '@8f4e/editor-state-types';
import { createEditorRenderRegistry, registerWebUiConfig } from '@8f4e/web-ui';
import { disposeAll } from './disposeAll';
import createEventDispatcher from './events';
import type { EditorPluginContext } from './plugins';

/** Creates the core services and configuration shared by mounted editors and headless plugin tests. */
export function createEditorServices({ featureFlags, callbacks, editorConfigSchemaContributions }: Options) {
	const dispatcher = createEventDispatcher();
	const events: EventDispatcher = dispatcher;
	const cleanups = [dispatcher.dispose];
	const dispose = () => disposeAll(cleanups);

	try {
		const store = initializeEditorState(events, { featureFlags, callbacks });
		cleanups.push(store.dispose);
		registerWebUiConfig(store);
		if (editorConfigSchemaContributions) store.registerConfigSchemas(editorConfigSchemaContributions);
		const context = {
			store,
			events,
			menus: store.menus,
			layout: store.layout,
			loading: store.loading,
			renderRegistry: createEditorRenderRegistry(),
		} satisfies EditorPluginContext;
		return { context, dispatchAsync: dispatcher.dispatchAsync, dispose };
	} catch (error) {
		dispose();
		throw error;
	}
}
