import type { EditorPlugin } from '@8f4e/editor-core';
import {
	claimGapFocus,
	createCodeErrorContribution,
	getDirectiveGroupPath,
	matchRuntimeDirectives,
	resolveConfigSource,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import type {
	CodeBlockPointerDownEvent,
	CodeError,
	EditorCodeBlock,
	EditorLifecycleEvents,
	FocusedGapKeyDownEvent,
	InternalPointerEvent,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { drawHexEditor } from './draw';
import {
	DEFAULT_COLUMNS,
	DEFAULT_ROWS,
	getColumns,
	type HexEditorState,
	maxFirstRow,
	scrollToRow,
	selectByte,
} from './model';
import { type HexWidget, prepareHexPresentation } from './presentation';

type ResolvedHexEditor =
	| Pick<HexEditorState, 'writable' | 'bytes' | 'columns' | 'rows' | 'fixedWidth'>
	| { error: string };

const MIN_ROWS = 4;
const MAX_DIMENSION = 64;

function isValidDimension(argument: string | undefined, value: number, minimum = 1): boolean {
	return argument === undefined || (/^\d+$/.test(argument) && value >= minimum && value <= MAX_DIMENSION);
}

export const hexEditorPlugin: EditorPlugin = {
	id: 'hex-editor',
	setup: ({ store, events, layout, renderRegistry }) => {
		const state = store.getState();
		const diagnostics = createCodeErrorContribution(store, 'hex-editor');
		const editorsByBlock = new WeakMap<EditorCodeBlock, HexEditorState[]>();
		const widgetsByBlock = new WeakMap<EditorCodeBlock, HexWidget[]>();
		const contribution = layout.createContribution();
		const refreshPresentation = (block: EditorCodeBlock, editor: HexEditorState) => {
			const widget = widgetsByBlock.get(block)?.find(widget => widget.editor === editor);
			if (widget) widget.presentation = prepareHexPresentation(editor, widget.presentation.width, state.viewport);
		};
		const readEditor = (codeBlock: EditorCodeBlock, directive: ParsedDirectiveRecord): ResolvedHexEditor => {
			const [path, width, height] = directive.args;
			if (!path) return { error: '@hex requires a config path.' };
			if (directive.args.length > 3)
				return { error: '@hex expects a config path, optional width, and optional height.' };
			const columns = width === undefined ? DEFAULT_COLUMNS : Number(width);
			const rows = height === undefined ? DEFAULT_ROWS : Number(height);
			if (!isValidDimension(width, columns))
				return { error: `@hex: width must be an integer from 1 to ${MAX_DIMENSION}.` };
			if (!isValidDimension(height, rows, MIN_ROWS))
				return { error: `@hex: height must be an integer from ${MIN_ROWS} to ${MAX_DIMENSION}.` };
			const source = resolveConfigSource(state, getDirectiveGroupPath(codeBlock), path);
			if (!source) return { error: `@hex: unknown config path '${path}'.` };
			if (!(source.value instanceof Uint8Array)) return { error: `@hex: config '${path}' must be binary data.` };
			return { writable: source.writable, bytes: source.value, columns, rows, fixedWidth: width !== undefined };
		};
		const refreshErrors = () => {
			const errors: CodeError[] = [];
			for (const codeBlock of walkProjectBlocks(state.project.rootLevel)) {
				for (const directive of matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'hex' }])) {
					const result = readEditor(codeBlock, directive);
					if ('error' in result)
						errors.push({
							codeBlockId: codeBlock.creationIndex,
							lineNumber: directive.sourceLineIndex,
							message: result.error,
						});
				}
			}
			diagnostics.update(errors);
		};
		const prepareBlock = (codeBlock: EditorCodeBlock) => {
			const previous = [...(editorsByBlock.get(codeBlock) ?? [])];
			const editors: HexEditorState[] = [];
			for (const directive of matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'hex' }])) {
				const [path] = directive.args;
				const index = previous.findIndex(editor => editor.directive.args[0] === path);
				const retained = index === -1 ? undefined : previous.splice(index, 1)[0];
				const result = readEditor(codeBlock, directive);
				if ('error' in result || !result.bytes.length) continue;
				const changed =
					retained?.bytes !== result.bytes || retained.columns !== result.columns || retained.rows !== result.rows;
				const editor = retained ?? { focusTarget: Symbol('hex'), selected: 0, firstRow: 0 };
				const updated: HexEditorState = Object.assign(editor, { directive, ...result });
				if (changed) {
					selectByte(updated, updated.selected);
					refreshPresentation(codeBlock, updated);
				}
				editors.push(updated);
			}
			editorsByBlock.set(codeBlock, editors);
			contribution.update(codeBlock, {
				gaps: editors.map(editor => ({
					sourceLineIndex: editor.directive.sourceLineIndex,
					heightInRows: editor.rows,
					focusTarget: editor.focusTarget,
				})),
				minGridWidth: editors.length
					? Math.max(
							32,
							codeBlock.lineNumberColumnWidth + 2 + Math.max(...editors.map(editor => getColumns(editor).width))
						)
					: undefined,
			});
		};
		const syncDirectives = ({ configChanged }: EditorLifecycleEvents['projectDirectivesChanged']) => {
			if (configChanged) for (const codeBlock of state.project.activeLevel.blocks) prepareBlock(codeBlock);
			refreshErrors();
		};
		events.on('projectDirectivesChanged', syncDirectives);
		const unsubscribe = layout.subscribe({
			request: ({ codeBlock }) => prepareBlock(codeBlock),
			settled: ({ codeBlock }) => {
				const widgets: HexWidget[] = [];
				const { vGrid, hGrid } = state.viewport;
				const x = (codeBlock.lineNumberColumnWidth + 2) * vGrid;
				for (const [index, editor] of (editorsByBlock.get(codeBlock) ?? []).entries()) {
					const gap = contribution.getGap(codeBlock, index);
					if (gap) {
						widgets.push({
							editor,
							x,
							y: gap.startGridRow * hGrid,
							presentation: prepareHexPresentation(
								editor,
								editor.fixedWidth ? getColumns(editor).width * vGrid : codeBlock.width - x,
								state.viewport
							),
						});
					}
				}
				widgetsByBlock.set(codeBlock, widgets);
			},
		});
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock }) => {
			for (const widget of widgetsByBlock.get(codeBlock) ?? []) {
				const focused =
					state.project.activeLevel.selectedBlock === codeBlock &&
					codeBlock.focus.kind === 'gap' &&
					codeBlock.focus.focusTarget === widget.editor.focusTarget;
				drawHexEditor(draw, widget, focused);
			}
		});
		refreshErrors();

		const commitByte = (codeBlock: EditorCodeBlock, editor: HexEditorState, value: number) => {
			if (editor.bytes[editor.selected] === value) return;
			const bytes = editor.bytes.slice();
			bytes[editor.selected] = value;
			store.setConfigValue(getDirectiveGroupPath(codeBlock), editor.directive.args[0], bytes);
		};

		let pendingEditor: { block: EditorCodeBlock; editor: HexEditorState } | undefined;
		const onFocusChanged = () => {
			if (!pendingEditor) return;
			const { block, editor } = pendingEditor;
			const focus = state.project.activeLevel.selectedBlock?.focus;
			if (focus?.kind === 'gap' && focus.focusTarget === editor.focusTarget) return;
			editor.pendingDigit = undefined;
			pendingEditor = undefined;
			refreshPresentation(block, editor);
		};
		store.subscribe('project.activeLevel.selectedBlock.focus', onFocusChanged);

		const handleKey = (editor: HexEditorState, event: FocusedGapKeyDownEvent) => {
			if (event.key === 'Escape') {
				editor.pendingDigit = undefined;
				pendingEditor = undefined;
				event.leaveFocus();
				return;
			}
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			const { selected } = editor;
			switch (event.key) {
				case 'ArrowLeft':
					selectByte(editor, selected - 1);
					return;
				case 'ArrowRight':
					selectByte(editor, selected + 1);
					return;
				case 'ArrowUp':
					selectByte(editor, selected - editor.columns);
					return;
				case 'ArrowDown':
					selectByte(editor, selected + editor.columns);
					return;
				case 'PageUp':
				case 'PageDown': {
					const delta = event.key === 'PageUp' ? -editor.rows : editor.rows;
					const firstRow = editor.firstRow + delta;
					selectByte(editor, selected + editor.columns * delta);
					scrollToRow(editor, firstRow);
					return;
				}
			}
			if (state.editorMode !== 'edit' || !editor.writable || !/^[0-9a-f]$/i.test(event.key)) return;
			const digit = Number.parseInt(event.key, 16);
			if (editor.pendingDigit === undefined) {
				editor.pendingDigit = digit;
				pendingEditor = { block: event.codeBlock, editor };
			} else {
				const value = (editor.pendingDigit << 4) | digit;
				editor.pendingDigit = undefined;
				pendingEditor = undefined;
				commitByte(event.codeBlock, editor, value);
				selectByte(editor, selected + 1);
			}
		};
		const onKey = (event: FocusedGapKeyDownEvent) => {
			const editor = widgetsByBlock
				.get(event.codeBlock)
				?.find(widget => widget.editor.focusTarget === event.focusTarget)?.editor;
			if (!editor) return;
			handleKey(editor, event);
			// A committed byte can settle layout synchronously, so refresh the current widget.
			refreshPresentation(event.codeBlock, editor);
		};

		let dragging: { block: EditorCodeBlock; editor: HexEditorState; grabOffset: number; lastY: number } | undefined;
		const scroll = (block: EditorCodeBlock, widget: HexWidget, y: number, grabOffset: number) => {
			const { height, trackHeight } = widget.presentation.scrollbar;
			const travel = trackHeight - height;
			if (travel > 0) {
				scrollToRow(widget.editor, Math.round(((y - grabOffset) / travel) * maxFirstRow(widget.editor)));
				refreshPresentation(block, widget.editor);
			}
		};
		const onPointerDown = (event: CodeBlockPointerDownEvent) => {
			const block = event.codeBlock;
			const { vGrid, hGrid } = state.viewport;
			const x = event.x - block.x + state.viewport.x;
			const y = event.y - block.y + state.viewport.y;
			const widget = widgetsByBlock
				.get(block)
				?.find(
					widget =>
						x >= widget.x &&
						x < widget.x + widget.presentation.width &&
						y >= widget.y &&
						y < widget.y + widget.presentation.scrollbar.trackHeight
				);
			if (!widget) return;
			const editor = widget.editor;
			claimGapFocus(store, block, editor.focusTarget);
			event.stopPropagation = true;
			const { columns, scrollbar, scrollbarX } = widget.presentation;
			const col = Math.floor((x - widget.x) / vGrid);
			const localY = y - widget.y;
			if (x - widget.x >= scrollbarX) {
				const { top, height } = scrollbar;
				const onThumb = localY >= top && localY < top + height;
				const grabOffset = onThumb ? localY - top : height / 2;
				dragging = { block, editor, grabOffset, lastY: localY };
				if (!onThumb) scroll(block, widget, localY, grabOffset);
				return;
			}
			const byteColumn =
				col >= columns.hex && col < columns.hex + editor.columns * 3
					? Math.floor((col - columns.hex) / 3)
					: col >= columns.ascii && col < columns.ascii + editor.columns
						? col - columns.ascii
						: undefined;
			if (byteColumn !== undefined) {
				const index = (editor.firstRow + Math.floor(localY / hGrid)) * editor.columns + byteColumn;
				if (index < editor.bytes.length) {
					selectByte(editor, index);
					refreshPresentation(block, editor);
				}
			}
		};
		const onPointerMove = (event: InternalPointerEvent) => {
			if (!dragging) return;
			const { block, editor, grabOffset } = dragging;
			const widget = widgetsByBlock.get(block)?.find(widget => widget.editor === editor);
			if (widget) {
				const localY = event.y - block.y + state.viewport.y - widget.y;
				if (localY !== dragging.lastY) {
					dragging.lastY = localY;
					scroll(block, widget, localY, grabOffset);
				}
			}
			event.stopPropagation = true;
		};
		const onPointerUp = () => {
			dragging = undefined;
		};
		events.on('focusedGapKeyDown', onKey);
		events.on('codeBlockPointerDown', onPointerDown, { capture: true, layer: INPUT_LAYERS.codeBlock });
		events.on('codeBlockPointerMove', onPointerMove, { capture: true, layer: INPUT_LAYERS.codeBlock });
		events.on('codeBlockPointerUp', onPointerUp, { layer: INPUT_LAYERS.codeBlock });
		return () => {
			events.off('projectDirectivesChanged', syncDirectives);
			store.unsubscribe('project.activeLevel.selectedBlock.focus', onFocusChanged);
			events.off('focusedGapKeyDown', onKey);
			events.off('codeBlockPointerDown', onPointerDown);
			events.off('codeBlockPointerMove', onPointerMove);
			events.off('codeBlockPointerUp', onPointerUp);
			unregisterDrawer();
			unsubscribe();
			contribution.dispose();
			diagnostics.dispose();
		};
	},
};
