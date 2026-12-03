import type { CodeBlockDrawer, EditorPluginContext } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { getVisualColumnForRawIndex } from '@8f4e/editor-state';
import type { CodeBlockLayoutsChangedEvent } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';

const CARET = textToGlyphIds('_');

export default function createCaretPresentation({
	store,
	events,
}: Pick<EditorPluginContext, 'events'> & {
	store: Pick<EditorPluginContext['store'], 'getState' | 'subscribe' | 'unsubscribe'>;
}) {
	const state = store.getState();
	let x = 0;
	const prepare = () => {
		const block = state.project.activeLevel.selectedBlock;
		if (block?.focus.kind !== 'source') return;
		const { row, col } = block.focus;
		const tabStops = block.tabStopsByLine[row] || [];
		const visualColumn = getVisualColumnForRawIndex(block.code[row] || '', col, tabStops);
		x = (visualColumn + block.lineNumberColumnWidth + 2) * state.viewport.vGrid;
	};
	const drawCaret: CodeBlockDrawer = ({ draw, codeBlock }) => {
		if (
			state.editorMode !== 'edit' ||
			state.project.activeLevel.selectedBlock !== codeBlock ||
			codeBlock.focus.kind !== 'source'
		)
			return;
		draw.drawGlyphs(x, codeBlock.focus.y, CARET, PALETTE_INDICES.inkBase);
	};

	const onLayoutsChanged = ({ level, codeBlocks }: CodeBlockLayoutsChangedEvent) => {
		if (level !== state.project.activeLevel) return;
		if (state.project.activeLevel.selectedBlock && codeBlocks.includes(state.project.activeLevel.selectedBlock))
			prepare();
	};
	events.on('codeBlockLayoutsChanged', onLayoutsChanged);
	store.subscribe('project.activeLevel.selectedBlock', prepare);
	prepare();
	return {
		drawCaret,
		dispose: () => {
			events.off('codeBlockLayoutsChanged', onLayoutsChanged);
			store.unsubscribe('project.activeLevel.selectedBlock', prepare);
		},
	};
}
