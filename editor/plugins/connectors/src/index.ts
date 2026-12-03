import type { EditorPlugin } from '@8f4e/editor-core';
import { subscribeToBlockPreparation } from '@8f4e/editor-state';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import drawConnectors from './drawer/connectors';
import deriveConnectors from './layout/deriveConnectors';
import type { ConnectorWidgets } from './types';

/** Owns input/output connector sprite presentation for one editor. */
export const connectorsPlugin: EditorPlugin = {
	id: 'connectors',
	setup: ({ store, layout, renderRegistry }) => {
		const widgetsByBlock = new WeakMap<EditorCodeBlock, ConnectorWidgets>();
		const unsubscribe = subscribeToBlockPreparation(store, layout, 'compiler.result', {
			settled: ({ codeBlock, state }) => {
				widgetsByBlock.set(codeBlock, deriveConnectors(codeBlock, state));
			},
		});
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, state, codeBlock, memoryViews }) => {
			const widgets = widgetsByBlock.get(codeBlock);
			if (widgets) drawConnectors(draw, state, widgets, memoryViews);
		});
		return () => {
			unsubscribe();
			unregisterDrawer();
		};
	},
};
