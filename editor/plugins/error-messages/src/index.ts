import type { EditorPlugin } from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { getCodeBlockErrors, subscribeToBlockPreparation, wrapText } from '@8f4e/editor-state';
import type { CodeBlockLayoutContext, EditorCodeBlock } from '@8f4e/editor-state-types';
import { type GlyphIds, textToGlyphIds } from '@8f4e/web-ui';
import { installGlobalErrors } from './global-errors';

export const errorMessagesPlugin: EditorPlugin = {
	id: 'error-messages',
	setup: ({ store, layout, renderRegistry }) => {
		const disposeGlobalErrors = installGlobalErrors({ store, renderRegistry });
		const messagesByBlock = new WeakMap<EditorCodeBlock, Array<{ lines: GlyphIds[]; y: number }>>();
		const contribution = layout.createContribution({ order: 1 });
		const prepare = ({ codeBlock, state }: CodeBlockLayoutContext) => {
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
			contribution.update(codeBlock, {
				verticalSpaceAfterSourceLine: messages.map(message => ({
					sourceLineIndex: message.sourceLineIndex,
					heightInRows: message.lines.length,
				})),
			});
			messagesByBlock.set(
				codeBlock,
				messages.flatMap(({ lines }, index) => {
					const gap = contribution.getGap(codeBlock, index);
					return gap ? [{ lines: lines.map(textToGlyphIds), y: gap.startGridRow * state.viewport.hGrid }] : [];
				})
			);
		};
		const unsubscribePreparation = subscribeToBlockPreparation(store, layout, 'codeErrors', prepare);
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
			unsubscribePreparation();
			removeDrawer();
			contribution.dispose();
		};
	},
};
