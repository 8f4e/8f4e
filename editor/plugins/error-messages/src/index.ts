import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { getCodeBlockErrors, wrapText } from '@8f4e/editor-state';
import type { CodeBlockLayoutContext, EditorCodeBlock } from '@8f4e/editor-state-types';
import { type GlyphIds, textToGlyphIds } from '@8f4e/web-ui';
import { installGlobalErrors } from './global-errors';

export const errorMessagesPlugin: EditorPlugin = {
	id: 'error-messages',
	setup: ({ store, layout, renderRegistry }) => {
		const disposeGlobalErrors = installGlobalErrors({ store, renderRegistry });
		const messagesByBlock = new WeakMap<EditorCodeBlock, Array<{ lines: GlyphIds[]; y: number }>>();
		const requestedByBlock = new WeakMap<EditorCodeBlock, Array<{ sourceLineIndex: number; lines: string[] }>>();
		const contribution = layout.createContribution({ order: 1 });
		const request = ({ codeBlock, state }: CodeBlockLayoutContext) => {
			const wrapWidth = Math.floor(codeBlock.width / state.viewport.vGrid) - 1;
			const messages = getCodeBlockErrors(state, codeBlock).flatMap(error => {
				const row = codeBlock.displayModel.sourceLineIndexToDisplayRow[error.lineNumber];
				return row === undefined
					? []
					: [
							{
								sourceLineIndex: error.lineNumber,
								lines: [' Error:', ...wrapText(error.message, wrapWidth).map(line => ' ' + line)],
							},
						];
			});
			requestedByBlock.set(codeBlock, messages);
			return contribution.update(codeBlock, {
				gaps: messages.map(message => ({
					sourceLineIndex: message.sourceLineIndex,
					heightInRows: message.lines.length,
				})),
			});
		};
		const prepare = ({ codeBlock, state }: CodeBlockLayoutContext) => {
			const messages = requestedByBlock.get(codeBlock) ?? [];
			messagesByBlock.set(
				codeBlock,
				messages.flatMap(({ lines }, index) => {
					const gap = contribution.getGap(codeBlock, index);
					return gap ? [{ lines: lines.map(textToGlyphIds), y: gap.startGridRow * state.viewport.hGrid }] : [];
				})
			);
		};
		const unsubscribeLayout = layout.subscribe({ request, settled: prepare });
		const refreshErrors = () => {
			const state = store.getState();
			if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
			for (const codeBlock of state.project.activeLevel.blocks) {
				const context = { codeBlock, state };
				// Changed requests prepare through the settled layout phase; same-height text changes only redraw.
				if (!request(context)) prepare(context);
			}
		};
		store.subscribe('codeErrors', refreshErrors);
		const removeDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock, state }) => {
			for (const { lines, y } of messagesByBlock.get(codeBlock) ?? []) {
				draw.drawFill(0, y, PALETTE_INDICES.negativeSurface, codeBlock.width, lines.length * state.viewport.hGrid);
				lines.forEach((line, row) =>
					draw.drawGlyphs(0, y + row * state.viewport.hGrid, line, PALETTE_INDICES.negativeOn)
				);
			}
		});
		return () => {
			disposeGlobalErrors();
			store.unsubscribe('codeErrors', refreshErrors);
			unsubscribeLayout();
			removeDrawer();
			contribution.dispose();
		};
	},
};
