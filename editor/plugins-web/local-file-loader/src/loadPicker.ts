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
import { pickerRowLabel } from './pickerLabel';
import { decodePath, type LocalRequest, requestKey } from './resolveLocalPath';

export interface LocalLoadPickerEntry {
	directive: ParsedDirectiveRecord;
	request: LocalRequest;
	selectedPath?: string;
}

export type LoadPickerCatalog =
	| { status: 'pending' }
	| { status: 'failed'; message?: string }
	| { status: 'connect' | 'reconnect' | 'connected' }
	| { status: 'done'; files: readonly string[] };

interface PickerOptions {
	readLoads: (block: EditorCodeBlock) => readonly LocalLoadPickerEntry[];
	readCatalog: (request: LocalRequest) => LoadPickerCatalog | undefined;
	retryCatalog: (request: LocalRequest) => void;
	connectDirectory: (alias: string) => void;
	onDirectoryChange: () => void;
	selectFile: (block: EditorCodeBlock, entry: LocalLoadPickerEntry, path: string) => void;
}

const MAX_FILE_ROWS = 5;
const MIN_COLUMNS = 34;
const EDIT_MODE = textToGlyphIds('Switch to edit mode to choose');
const READ_ONLY = textToGlyphIds('Read-only file picker');
const LOADING = textToGlyphIds('Loading file list...');
const SCROLL_UP = textToGlyphIds('▲');
const SCROLL_DOWN = textToGlyphIds('▼');

interface PickerScrollbar {
	x: number;
	width: number;
	trackTop: number;
	trackHeight: number;
	thumbTop: number;
	thumbHeight: number;
}

interface Picker {
	entry: LocalLoadPickerEntry;
	focusTarget: symbol;
	request: LocalRequest;
	parentPath?: string;
	catalog?: LoadPickerCatalog;
	files: readonly string[];
	firstRow: number;
	cursor: number;
	unlistedSelection?: string;
	bounds?: {
		x: number;
		y: number;
		width: number;
		height: number;
		fileAreaHeight: number;
		title: GlyphIds;
		fileRows: readonly { path: string; glyphs: GlyphIds }[];
		savedGlyphs?: GlyphIds;
		scrollbar?: PickerScrollbar;
	};
}

function fileRows(picker: Picker): number {
	return Math.min(MAX_FILE_ROWS, picker.files.length);
}

function maxFirstRow(picker: Picker): number {
	return picker.files.length - fileRows(picker);
}

function displayLabel(label: string, columns: number): GlyphIds {
	return textToGlyphIds(label.length <= columns ? label : `${label.slice(0, columns - 3)}...`);
}

function parentDirectory(path: string): string | undefined {
	const separator = path.lastIndexOf('/', path.length - 2);
	return separator < 0 ? undefined : path.slice(0, separator + 1);
}

function pickerTitle(picker: Picker, columns: number): GlyphIds {
	const { catalog, request } = picker;
	if (!catalog || catalog.status === 'pending') return LOADING;
	if (catalog.status === 'failed') return displayLabel(catalog.message ?? 'File list failed. Click to retry', columns);
	if (catalog.status === 'connect') return displayLabel(`Connect ${request.alias}`, columns);
	if (catalog.status === 'reconnect') return displayLabel(`Reconnect ${request.alias}`, columns);
	const label = request.kind === 'directory' ? `${decodePath(request.path).join('/')}/` : request.alias;
	return displayLabel(label, columns);
}

/** Install local folder actions and the optional @loadLocal browser beneath the source line. */
export function installLoadPicker(
	{ store, events, layout, renderRegistry }: EditorPluginContext,
	{ readLoads, readCatalog, retryCatalog, connectDirectory, selectFile, onDirectoryChange }: PickerOptions
) {
	const state = store.getState();
	const contribution = layout.createContribution();
	let pickers = new WeakMap<EditorCodeBlock, Picker[]>();
	const canSelect = (block: EditorCodeBlock) => state.editorMode === 'edit' && !block.readOnly;
	const getPicker = (block: EditorCodeBlock, entry: LocalLoadPickerEntry): Picker => {
		const previous = pickers
			.get(block)
			?.find(
				picker =>
					picker.entry.directive.sourceLineIndex === entry.directive.sourceLineIndex &&
					picker.entry.directive.args[0] === entry.directive.args[0] &&
					picker.entry.request.kind === entry.request.kind
			);
		if (
			previous &&
			requestKey(previous.entry.request) === requestKey(entry.request) &&
			previous.entry.selectedPath === entry.selectedPath
		) {
			return previous;
		}
		// An edit or undo restores the authored folder while keeping keyboard focus on the directive.
		return {
			entry,
			request: entry.request,
			files: [],
			focusTarget: previous?.focusTarget ?? Symbol('local-file-picker'),
			firstRow: 0,
			cursor: 0,
		};
	};

	const getRequests = (): readonly LocalRequest[] =>
		state.project.activeLevel.blocks.flatMap(block => readLoads(block).map(entry => getPicker(block, entry).request));

	const prepareRequests = (block: EditorCodeBlock) => {
		const entries: Picker[] = [];
		for (const entry of readLoads(block)) {
			const picker = getPicker(block, entry);
			const { request } = picker;
			const catalog = readCatalog(request);
			if (request.kind === 'permission' && (!catalog || catalog.status === 'pending' || catalog.status === 'connected'))
				continue;

			picker.entry = entry;
			if (picker.catalog !== catalog) {
				picker.catalog = catalog;
				const showParent = request.kind === 'directory' && (catalog?.status === 'done' || catalog?.status === 'failed');
				picker.parentPath = showParent ? parentDirectory(request.path) : undefined;
				const files = catalog?.status === 'done' ? catalog.files : [];
				picker.files = picker.parentPath ? [picker.parentPath, ...files] : files;
				const selectedIndex = picker.files.indexOf(entry.selectedPath ?? '');
				picker.unlistedSelection =
					catalog?.status === 'done' && selectedIndex === -1 && requestKey(request) === requestKey(entry.request)
						? entry.selectedPath
						: undefined;
				picker.cursor = Math.max(0, selectedIndex);
				picker.firstRow = Math.max(0, picker.cursor - MAX_FILE_ROWS + 1);
			}
			entries.push(picker);
		}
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
			const trackHeight = fileAreaHeight - 2 * hGrid;
			let scrollbar: PickerScrollbar | undefined;
			if (scrollRange > 0 && trackHeight > 0) {
				const trackTop = 2 * hGrid;
				const thumbHeight = Math.min(
					trackHeight - 1,
					Math.max(hGrid, Math.round((trackHeight * visibleRows) / picker.files.length))
				);
				const travel = trackHeight - thumbHeight;
				scrollbar = {
					x: width - scrollbarWidth,
					width: scrollbarWidth,
					trackTop,
					trackHeight,
					thumbTop: trackTop + Math.round((picker.firstRow / scrollRange) * travel),
					thumbHeight,
				};
			}
			picker.bounds = {
				x,
				y: gap.startGridRow * hGrid,
				width,
				height: gap.heightInRows * hGrid,
				fileAreaHeight,
				title: pickerTitle(picker, columns - 2),
				fileRows: picker.files.slice(picker.firstRow, picker.firstRow + visibleRows).map(file => ({
					path: file,
					glyphs: displayLabel(file === picker.parentPath ? '..' : pickerRowLabel(file), columns - (scrollbar ? 4 : 2)),
				})),
				savedGlyphs:
					picker.unlistedSelection === undefined
						? undefined
						: displayLabel(`Saved: ${pickerRowLabel(picker.unlistedSelection)}`, columns - 2),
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
			const title =
				picker.catalog?.status !== 'done' || canSelect(codeBlock)
					? bounds.title
					: codeBlock.readOnly
						? READ_ONLY
						: EDIT_MODE;
			draw.startGroup(bounds.x, bounds.y);
			draw.drawFill(0, 0, color.surfaceRaised1, bounds.width, bounds.height);
			draw.drawFill(0, 0, color.surfaceRaised3, bounds.width, hGrid);
			draw.drawGlyphs(vGrid, 0, title, picker.catalog?.status === 'failed' ? color.negativeSoft : color.inkBase);
			for (const [row, file] of bounds.fileRows.entries()) {
				const y = (row + 1) * hGrid;
				const selected = file.path === picker.entry.selectedPath;
				const cursor = focused && picker.firstRow + row === picker.cursor;
				const width = bounds.scrollbar?.x ?? bounds.width;
				if (selected || cursor)
					draw.drawFill(0, y, selected ? color.selectionSurface : color.surfaceRaised2, width, hGrid);
				draw.drawGlyphs(vGrid, y, file.glyphs, selected ? color.selectionInk : color.inkBase);
			}
			if (bounds.scrollbar) {
				const { x, width, trackTop, trackHeight, thumbTop, thumbHeight } = bounds.scrollbar;
				const arrowX = x + Math.floor(vGrid / 2);
				const downButtonTop = trackTop + trackHeight;
				draw.drawFill(x, trackTop, color.surfaceRaised3, width, trackHeight);
				draw.drawFill(x, thumbTop, focused ? color.selectionSurface : color.mutedSoft, width, thumbHeight);
				draw.drawFill(x, hGrid, color.surfaceRaised2, width, hGrid);
				draw.drawFill(x, downButtonTop, color.surfaceRaised2, width, hGrid);
				draw.drawGlyphs(arrowX, hGrid, SCROLL_UP, picker.firstRow > 0 ? color.inkBase : color.mutedSoft);
				draw.drawGlyphs(
					arrowX,
					downButtonTop,
					SCROLL_DOWN,
					picker.firstRow < maxFirstRow(picker) ? color.inkBase : color.mutedSoft
				);
			}
			if (bounds.savedGlyphs)
				draw.drawGlyphs(vGrid, hGrid + bounds.fileAreaHeight, bounds.savedGlyphs, color.mutedSoft);
			draw.endGroup();
		}
	});

	const activate = (block: EditorCodeBlock, picker: Picker, path?: string) => {
		if (path?.endsWith('/')) {
			picker.request = { kind: 'directory', alias: picker.request.alias, path };
			onDirectoryChange();
		} else if (path) {
			if (canSelect(block)) selectFile(block, picker.entry, path);
		} else if (picker.catalog?.status === 'connect' || picker.catalog?.status === 'reconnect') {
			connectDirectory(picker.request.alias);
		} else if (picker.catalog?.status === 'failed') {
			retryCatalog(picker.request);
		}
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
			activate(block, picker, picker.files[picker.cursor]);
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
		| { path?: string; catalog?: LoadPickerCatalog }
	);
	let gesture: Gesture | undefined;
	const reset = () => {
		gesture = undefined;
	};
	const resetProject = () => {
		reset();
		pickers = new WeakMap();
	};
	const scrollToRow = (block: EditorCodeBlock, picker: Picker, row: number) => {
		const firstRow = Math.min(maxFirstRow(picker), Math.max(0, row));
		if (firstRow === picker.firstRow) return;
		picker.firstRow = firstRow;
		picker.cursor = Math.min(firstRow + fileRows(picker) - 1, Math.max(firstRow, picker.cursor));
		prepareGeometry(block);
	};
	const scroll = (block: EditorCodeBlock, picker: Picker, y: number, grabOffset: number) => {
		const scrollbar = picker.bounds?.scrollbar;
		if (!scrollbar) return;
		const { trackTop, trackHeight, thumbHeight } = scrollbar;
		const fraction = (y - trackTop - grabOffset) / (trackHeight - thumbHeight);
		scrollToRow(block, picker, Math.round(fraction * maxFirstRow(picker)));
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
		const { hGrid } = state.viewport;
		const scrollbar = bounds.scrollbar;
		if (scrollbar && x - bounds.x >= scrollbar.x && localY >= hGrid && localY < hGrid + bounds.fileAreaHeight) {
			const { trackTop, trackHeight, thumbTop, thumbHeight } = scrollbar;
			if (localY < trackTop) return scrollToRow(block, picker, picker.firstRow - 1);
			if (localY >= trackTop + trackHeight) return scrollToRow(block, picker, picker.firstRow + 1);
			const thumbY = localY - thumbTop;
			const onThumb = thumbY >= 0 && thumbY < thumbHeight;
			const grabOffset = onThumb ? thumbY : thumbHeight / 2;
			gesture = { block, picker, grabOffset, lastY: localY };
			if (!onThumb) scroll(block, picker, localY, grabOffset);
		} else {
			const path = hitFile(picker, x, y);
			if (path !== undefined || localY < hGrid) gesture = { block, picker, path, catalog: picker.catalog };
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
			!picker.bounds ||
			picker.catalog !== action.catalog ||
			!state.project.activeLevel.blocks.includes(block) ||
			!pickers.get(block)?.includes(picker)
		)
			return;
		const x = event.x + state.viewport.x - block.x;
		const y = event.y + state.viewport.y - block.y;
		if (action.path !== undefined && hitFile(picker, x, y) === action.path) {
			picker.cursor = picker.files.indexOf(action.path);
			activate(block, picker, action.path);
		} else if (action.path === undefined && hit(picker, x, y) && y - picker.bounds.y < state.viewport.hGrid) {
			activate(block, picker);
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
	events.on('projectWillReplace', resetProject);
	store.subscribe('dialogStack', reset);
	store.subscribe('contextMenu.open', reset);
	return {
		refresh,
		getRequests,
		dispose: () => {
			events.off('codeBlockPointerDown', onPointerDown);
			events.off('pointermove', onPointerMove);
			events.off('pointerup', onPointerUp);
			events.off('pointercancel', onPointerCancel);
			events.off('focusedGapKeyDown', onKey);
			events.off('projectWillReplace', resetProject);
			store.unsubscribe('dialogStack', reset);
			store.unsubscribe('contextMenu.open', reset);
			unsubscribeLayout();
			unregisterDrawer();
			contribution.dispose();
		},
	};
}
