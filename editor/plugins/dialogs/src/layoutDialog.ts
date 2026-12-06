import { wrapText } from '@8f4e/editor-state';
import type { DialogButton, DialogContent, Viewport } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import layoutButtons from './layoutButtons';
import type { DialogLayout } from './types';

const DIALOG_MIN_WIDTH_GRID_CELLS = 64;
const DIALOG_MAX_WIDTH_GRID_CELLS = 96;
const DIALOG_VERTICAL_GRID_CELLS_WITHOUT_TEXT = 5;

type DialogLayoutInput = Readonly<Omit<DialogContent, 'buttons'>> & {
	readonly buttons: readonly Readonly<DialogButton>[];
};

export default function layoutDialog(
	dialog: DialogLayoutInput,
	viewport: Readonly<Pick<Viewport, 'width' | 'height' | 'vGrid' | 'hGrid'>>
): DialogLayout {
	const { vGrid, hGrid } = viewport;
	const preferredWidth = Math.min(
		Math.max(viewport.width * 0.5, DIALOG_MIN_WIDTH_GRID_CELLS * vGrid),
		DIALOG_MAX_WIDTH_GRID_CELLS * vGrid
	);
	const availableWidth = viewport.width - 2 * vGrid;
	const width = Math.max(vGrid, Math.floor(Math.min(preferredWidth, availableWidth) / vGrid) * vGrid);
	const textWidth = Math.max(1, Math.floor(width / vGrid) - 2);
	const wrappedText = wrapText(dialog.text, textWidth);
	const buttonLayout = layoutButtons(dialog.buttons, width, wrappedText.length, vGrid, hGrid);
	const height = (wrappedText.length + buttonLayout.heightInGridRows + DIALOG_VERTICAL_GRID_CELLS_WITHOUT_TEXT) * hGrid;
	return {
		...dialog,
		title: textToGlyphIds(dialog.title.slice(0, textWidth)),
		wrappedText: wrappedText.map(textToGlyphIds),
		buttons: buttonLayout.buttons,
		width,
		height,
		x: Math.round((viewport.width - width) / 2 / vGrid) * vGrid,
		y: Math.round((viewport.height - height) / 2 / hGrid) * hGrid,
	};
}
