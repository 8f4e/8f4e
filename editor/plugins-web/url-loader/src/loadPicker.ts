import type { EditorPluginContext } from '@8f4e/editor-core';
import { PALETTE_INDICES as color } from '@8f4e/editor-palette';
import { claimGapFocus } from '@8f4e/editor-state';
import type {
	CodeBlockPointerDownEvent,
	EditorCodeBlock,
	FocusedGapKeyDownEvent,
	InternalPointerEvent,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { type GlyphIds, textToGlyphIds } from '@8f4e/web-ui';
import type { DirectoryManifestFile } from './directoryManifest';

export interface DirectoryLoadPickerEntry {
	directive: ParsedDirectiveRecord;
	directoryUrl: string;
	selectedPath?: string;
}

export type LoadPickerCatalog =
	| { status: 'pending' }
	| { status: 'failed' }
	| { status: 'done'; files: readonly DirectoryManifestFile[] };

interface PickerOptions {
	readDirectoryLoads: (block: EditorCodeBlock) => readonly DirectoryLoadPickerEntry[];
	readCatalog: (directoryUrl: string) => LoadPickerCatalog | undefined;
	retryCatalog: (directoryUrl: string) => void;
	selectFile: (block: EditorCodeBlock, entry: DirectoryLoadPickerEntry, path: string) => void;
}

const MAX_FILE_ROWS = 5;
const MIN_COLUMNS = 34;
const CHOOSE = textToGlyphIds('Choose a file');
const EDIT_MODE = textToGlyphIds('Switch to edit mode to choose');
const READ_ONLY = textToGlyphIds('Read-only file picker');
const LOADING = textToGlyphIds('Loading file list...');
const FAILED = textToGlyphIds('File list failed. Click to retry');
const EMPTY = textToGlyphIds('No files listed');
const NO_FILES: readonly DirectoryManifestFile[] = [];

interface Picker {
	entry: DirectoryLoadPickerEntry;
	focusTarget: symbol;
	files: readonly DirectoryManifestFile[];
	status: LoadPickerCatalog['status'];
	firstRow: number;
	cursor: number;
	unlistedSelection?: string;
	bounds?: {
		x: number;
		y: number;
		width: number;
		height: number;
		fileAreaHeight: number;
		fileRows: readonly { path: string; glyphs: GlyphIds }[];
		savedGlyphs?: GlyphIds;
		scrollbar?: { x: number; width: number; top: number; height: number; travel: number };
	};
}

function fileRows(picker: Picker): number {
	return Math.min(MAX_FILE_ROWS, picker.files.length);
}

function maxFirstRow(picker: Picker): number {
	return picker.files.length - fileRows(picker);
}

import { pickerRowLabel } from './pickerLabel';

function displayLabel(label: string, columns: number): GlyphIds {
	return textToGlyphIds(label.length <= columns ? label : `${label.slice(0, columns - 3)}...`);
}

/** Install the directory form of @load as a scrollable control beneath its source line. */
export function installLoadPicker(
	{ store, events, layout, renderRegistry }: EditorPluginContext,
	{ readDirectoryLoads, readCatalog, retryCatalog, selectFile }: PickerOptions
) {
	const state = store.getState();
	const contribution = layout.createContribution();
	const pickers = new WeakMap<EditorCodeBlock, Picker[]>();
	const canSelect = (block: EditorCodeBlock) => state.editorMode === 'edit' && !block.readOnly;
	const prepareRequests = (block: EditorCodeBlock) => {
		const previous = pickers.get(block) ?? [];
		const entries = readDirectoryLoads(block).map(entry => {
			const catalog = readCatalog(entry.directoryUrl);
			const files = catalog?.status === 'done' ? catalog.files : NO_FILES;
			const status = catalog?.status ?? 'pending';
			const retained = previous.find(
				picker =>
					picker.entry.directive.sourceLineIndex === entry.directive.sourceLineIndex &&
					picker.entry.directive.args[0] === entry.directive.args[0] &&
					picker.entry.directoryUrl === entry.directoryUrl
			);
			const picker: Picker = retained ?? {
				entry,
				files: NO_FILES,
				status,
				focusTarget: Symbol('load-picker'),
				firstRow: 0,
				cursor: 0,
			};
			if (!retained || files !== picker.files || entry.selectedPath !== picker.entry.selectedPath) {
				const selectedIndex = files.findIndex(file => file.path === entry.selectedPath);
				picker.unlistedSelection = selectedIndex === -1 ? entry.selectedPath : undefined;
				picker.cursor = Math.max(0, selectedIndex);
				if (picker.cursor < picker.firstRow || picker.cursor >= picker.firstRow + MAX_FILE_ROWS) {
					picker.firstRow = Math.max(0, picker.cursor - MAX_FILE_ROWS + 1);
				}
			}
			picker.entry = entry;
			picker.files = files;
			picker.status = status;
			picker.firstRow = Math.min(maxFirstRow(picker), picker.firstRow);
			return picker;
		});
		pickers.set(block, entries);
		return contribution.update(block, {
			gaps: entries.map(picker => ({
				sourceLineIndex: picker.entry.directive.sourceLineIndex,
				heightInRows: 1 + fileRows(picker) + Number(picker.unlistedSelection !== undefined),
				focusTarget: picker.focusTarget,
			})),
			minGridWidth: entries.length ? block.lineNumberColumnWidth + 2 + MIN_COLUMNS : undefined,
		});
	};

	const prepareGeometry = (block: EditorCodeBlock) => {
		const { vGrid, hGrid } = state.viewport;
		for (const [index, picker] of (pickers.get(block) ?? []).entries()) {
			const gap = contribution.getGap(block, index);
			if (gap === undefined) {
				picker.bounds = undefined;
				continue;
			}
			const x = (block.lineNumberColumnWidth + 2) * vGrid;
			const width = block.width - x;
			const columns = width / vGrid;
			const scrollbarWidth = 2 * vGrid;
			const scrollRange = maxFirstRow(picker);
			const visibleRows = fileRows(picker);
			const fileAreaHeight = visibleRows * hGrid;
			const thumbHeight =
				scrollRange > 0
					? Math.max(hGrid, Math.round((fileAreaHeight * visibleRows) / picker.files.length))
					: fileAreaHeight;
			const travel = fileAreaHeight - thumbHeight;
			const scrollbar =
				scrollRange > 0 && travel > 0
					? {
							x: width - scrollbarWidth,
							width: scrollbarWidth,
							top: Math.round((picker.firstRow / scrollRange) * travel),
							height: thumbHeight,
							travel,
						}
					: undefined;
			picker.bounds = {
				x,
				y: gap.startGridRow * hGrid,
				width,
				height: gap.heightInRows * hGrid,
				fileAreaHeight,
				fileRows: picker.files.slice(picker.firstRow, picker.firstRow + visibleRows).map(file => ({
					path: file.path,
					glyphs: displayLabel(pickerRowLabel(file), columns - (scrollbar ? 4 : 2)),
				})),
				savedGlyphs:
					picker.unlistedSelection === undefined
						? undefined
						: displayLabel(`Saved: ${picker.unlistedSelection}`, columns - 2),
				scrollbar,
			};
		}
	};
	const unsubscribeLayout = layout.subscribe({
		request: ({ codeBlock }) => prepareRequests(codeBlock),
		settled: ({ codeBlock }) => prepareGeometry(codeBlock),
	});
	const refresh = () => {
		for (const block of state.project.activeLevel.blocks) {
			if (!prepareRequests(block)) prepareGeometry(block);
		}
	};

	const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock }) => {
		const { vGrid, hGrid } = state.viewport;
		for (const picker of pickers.get(codeBlock) ?? []) {
			const bounds = picker.bounds;
			if (!bounds) continue;
			const focused =
				state.project.activeLevel.selectedBlock === codeBlock &&
				codeBlock.focus.kind === 'gap' &&
				codeBlock.focus.focusTarget === picker.focusTarget;
			const instructions = codeBlock.readOnly ? READ_ONLY : canSelect(codeBlock) ? CHOOSE : EDIT_MODE;
			const title =
				picker.status === 'pending'
					? LOADING
					: picker.status === 'failed'
						? FAILED
						: picker.files.length
							? instructions
							: EMPTY;
			draw.startGroup(bounds.x, bounds.y);
			draw.drawFill(0, 0, color.surfaceRaised1, bounds.width, bounds.height);
			draw.drawFill(0, 0, color.surfaceRaised3, bounds.width, hGrid);
			draw.drawGlyphs(vGrid, 0, title, picker.status === 'failed' ? color.negativeSoft : color.inkBase);
			for (const [row, file] of bounds.fileRows.entries()) {
				const y = (row + 1) * hGrid;
				const selected = file.path === picker.entry.selectedPath;
				const cursor = focused && picker.firstRow + row === picker.cursor;
				const width = bounds.scrollbar?.x ?? bounds.width;
				if (selected || cursor)
					draw.drawFill(0, y, selected ? color.selectionSurface : color.surfaceRaised2, width, hGrid);
				draw.drawGlyphs(vGrid, y, file.glyphs, selected ? color.selectionInk : color.inkBase);
			}
			const thumb = bounds.scrollbar;
			if (thumb) {
				draw.drawFill(thumb.x, hGrid, color.surfaceRaised3, thumb.width, bounds.fileAreaHeight);
				draw.drawFill(
					thumb.x,
					hGrid + thumb.top,
					focused ? color.selectionSurface : color.mutedSoft,
					thumb.width,
					thumb.height
				);
			}
			if (bounds.savedGlyphs)
				draw.drawGlyphs(vGrid, hGrid + bounds.fileAreaHeight, bounds.savedGlyphs, color.mutedSoft);
			draw.endGroup();
		}
	});

	const select = (block: EditorCodeBlock, picker: Picker, path: string) => {
		if (canSelect(block) && picker.entry.selectedPath !== path) selectFile(block, picker.entry, path);
	};
	const onKey = (event: FocusedGapKeyDownEvent) => {
		const block = event.codeBlock;
		const picker = pickers.get(block)?.find(picker => picker.focusTarget === event.focusTarget);
		if (!picker || state.dialogStack.length || state.contextMenu.open) return;
		if (event.key === 'Escape') {
			event.leaveFocus();
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
		if (event.key === 'Enter' || event.key === ' ') {
			const file = picker.files[picker.cursor];
			if (file) select(block, picker, file.path);
			else if (picker.status === 'failed') retryCatalog(picker.entry.directoryUrl);
			return;
		}
		const count = fileRows(picker);
		const up = event.key === 'ArrowUp' || event.key === 'PageUp';
		if (!up && event.key !== 'ArrowDown' && event.key !== 'PageDown') return;
		if (
			!count ||
			(event.key === 'ArrowUp' && picker.cursor === 0) ||
			(event.key === 'ArrowDown' && picker.cursor === picker.files.length - 1)
		) {
			event.leaveFocus(up ? 'up' : 'down');
			return;
		}
		const delta = (event.key === 'PageUp' || event.key === 'PageDown' ? count : 1) * (up ? -1 : 1);
		picker.cursor = Math.min(picker.files.length - 1, Math.max(0, picker.cursor + delta));
		picker.firstRow = Math.max(picker.cursor - count + 1, Math.min(picker.cursor, picker.firstRow));
		prepareGeometry(block);
	};

	type Gesture = { block: EditorCodeBlock; picker: Picker } & (
		| { grabOffset: number; lastY: number }
		| { path?: string }
	);
	let gesture: Gesture | undefined;
	const reset = () => {
		gesture = undefined;
	};
	const scroll = (block: EditorCodeBlock, picker: Picker, y: number, grabOffset: number) => {
		const scrollbar = picker.bounds?.scrollbar;
		if (!scrollbar) return;
		const fraction = Math.min(1, Math.max(0, (y - state.viewport.hGrid - grabOffset) / scrollbar.travel));
		const firstRow = Math.round(fraction * maxFirstRow(picker));
		if (firstRow === picker.firstRow) return;
		picker.firstRow = firstRow;
		picker.cursor = Math.min(firstRow + fileRows(picker) - 1, Math.max(firstRow, picker.cursor));
		prepareGeometry(block);
	};
	const hit = (picker: Picker, x: number, y: number) => {
		const bounds = picker.bounds;
		return bounds && x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
	};
	const hitFile = (picker: Picker, x: number, y: number): string | undefined => {
		const bounds = picker.bounds;
		if (!bounds || !hit(picker, x, y)) return;
		if (bounds.scrollbar && x - bounds.x >= bounds.scrollbar.x) return;
		return bounds.fileRows[Math.floor((y - bounds.y) / state.viewport.hGrid) - 1]?.path;
	};
	const onPointerDown = (event: CodeBlockPointerDownEvent) => {
		reset();
		if (event.buttons !== 1) return;
		const { codeBlock: block, relativeX: x, relativeY: y } = event;
		const picker = pickers.get(block)?.find(picker => hit(picker, x, y));
		const bounds = picker?.bounds;
		if (!picker || !bounds) return;
		claimGapFocus(store, block, picker.focusTarget);
		event.stopPropagation = true;
		const localY = y - bounds.y;
		const thumb = bounds.scrollbar;
		const fileAreaY = localY - state.viewport.hGrid;
		if (thumb && x - bounds.x >= thumb.x && fileAreaY >= 0 && fileAreaY < bounds.fileAreaHeight) {
			const thumbY = fileAreaY - thumb.top;
			const onThumb = thumbY >= 0 && thumbY < thumb.height;
			const grabOffset = onThumb ? thumbY : thumb.height / 2;
			gesture = { block, picker, grabOffset, lastY: localY };
			if (!onThumb) scroll(block, picker, localY, grabOffset);
		} else {
			const path = hitFile(picker, x, y);
			if (path !== undefined || picker.status === 'failed') gesture = { block, picker, path };
		}
	};
	const onPointerMove = (event: InternalPointerEvent) => {
		if (!gesture) return;
		event.stopPropagation = true;
		if (event.buttons !== 1) return reset();
		const { block, picker } = gesture;
		const bounds = picker.bounds;
		if (!bounds || !pickers.get(block)?.includes(picker) || !state.project.activeLevel.blocks.includes(block))
			return reset();
		if ('grabOffset' in gesture) {
			const y = event.y + state.viewport.y - block.y - bounds.y;
			if (y !== gesture.lastY) {
				gesture.lastY = y;
				scroll(block, picker, y, gesture.grabOffset);
			}
		}
	};
	const onPointerUp = (event: InternalPointerEvent) => {
		if (!gesture) return;
		const { block, picker, ...action } = gesture;
		reset();
		event.stopPropagation = true;
		if (
			'grabOffset' in action ||
			!state.project.activeLevel.blocks.includes(block) ||
			!pickers.get(block)?.includes(picker)
		)
			return;
		const x = event.x + state.viewport.x - block.x;
		const y = event.y + state.viewport.y - block.y;
		if (action.path !== undefined && hitFile(picker, x, y) === action.path) {
			picker.cursor = picker.files.findIndex(file => file.path === action.path);
			select(block, picker, action.path);
		} else if (action.path === undefined && picker.status === 'failed' && hit(picker, x, y)) {
			retryCatalog(picker.entry.directoryUrl);
		}
	};
	const onPointerCancel = (event: InternalPointerEvent) => {
		if (gesture) event.stopPropagation = true;
		reset();
	};
	const inputLayer = { capture: true, layer: INPUT_LAYERS.codeBlock };
	events.on('codeBlockPointerDown', onPointerDown, inputLayer);
	events.on('pointermove', onPointerMove, inputLayer);
	events.on('pointerup', onPointerUp, inputLayer);
	events.on('pointercancel', onPointerCancel, inputLayer);
	events.on('focusedGapKeyDown', onKey);
	events.on('projectWillReplace', reset);
	store.subscribe('dialogStack', reset);
	store.subscribe('contextMenu.open', reset);
	return {
		refresh,
		dispose: () => {
			events.off('codeBlockPointerDown', onPointerDown);
			events.off('pointermove', onPointerMove);
			events.off('pointerup', onPointerUp);
			events.off('pointercancel', onPointerCancel);
			events.off('focusedGapKeyDown', onKey);
			events.off('projectWillReplace', reset);
			store.unsubscribe('dialogStack', reset);
			store.unsubscribe('contextMenu.open', reset);
			unsubscribeLayout();
			unregisterDrawer();
			contribution.dispose();
		},
	};
}
