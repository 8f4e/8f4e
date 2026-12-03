import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import type { EventDispatcher, Options } from '@8f4e/editor-state-types';
import initializeEditorState from '../../initializeEditorState';

/** Use the authored config provider in integration tests that load @config source. */
export default function initializeConfigTestState(events: EventDispatcher, options: Options) {
	const store = initializeEditorState(events, options);
	configDirectivePlugin.setup({ store });
	return store;
}
