import type { EditorPlugin } from '@8f4e/editor-core';
import {
	claimGapFocus,
	createCodeErrorContribution,
	getDirectiveGroupPath,
	isMemoryAddress,
	matchRuntimeDirectives,
	resolveConfigSource,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, resolveMemoryAddress } from '@8f4e/editor-state/memory';
import type {
	CodeBlockPointerDownEvent,
	CodeError,
	EditorCodeBlock,
	EditorLifecycleEvents,
	FocusedGapKeyDownEvent,
	InternalPointerEvent,
	MemoryWriter,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { drawHexEditor } from './draw';
import {
	DEFAULT_COLUMNS,
	DEFAULT_ROWS,
	getByteLength,
	getColumns,
	type HexEditorState,
	maxFirstRow,
	scrollToRow,
	selectByte,
} from './model';
import { type HexWidget, prepareHexPresentation } from './presentation';

type ResolvedHexEditor = Pick<HexEditorState, 'source' | 'columns' | 'rows'> | { error: string } | undefined;

const MIN_ROWS = 4;
const MAX_DIMENSION = 64;

function isValidDimension(argument: string | undefined, value: number, minimum = 1): boolean {
	return argument === undefined || (/^\d+$/.test(argument) && value >= minimum && value <= MAX_DIMENSION);
}

/** Creates a hex editor. Pass the compiler's writer to enable live byte edits. */
export function createHexEditorPlugin({ writeMemory }: { writeMemory?: MemoryWriter } = {}): EditorPlugin {
	const setup: EditorPlugin['setup'] = ({ store, events, layout, renderRegistry }) => {
		const state = store.getState();
		const diagnostics = createCodeErrorContribution(store, 'hex-editor');
		const editorsByBlock = new WeakMap<EditorCodeBlock, HexEditorState[]>();
		const widgetsByBlock = new WeakMap<EditorCodeBlock, HexWidget[]>();
		const contribution = layout.createContribution();
		let pendingEditor: HexEditorState | undefined;
		const hasCurrentCompile = () => state.compiler.result.inputRevision === state.compilerInputRevision;
		const refreshPresentation = (block: EditorCodeBlock, editor: HexEditorState) => {
			const widget = widgetsByBlock.get(block)?.find(widget => widget.editor === editor);
			if (widget) widget.presentation = prepareHexPresentation(editor, state.viewport, widget.presentation.width);
		};
		const readEditor = (codeBlock: EditorCodeBlock, directive: ParsedDirectiveRecord): ResolvedHexEditor => {
			const [target, width, height] = directive.args;
			if (!target) return { error: '@hex requires a config path or a memory address.' };
			if (directive.args.length > 3)
				return { error: '@hex expects a config path or a memory address, optional width, and optional height.' };
			const columns = width === undefined ? DEFAULT_COLUMNS : Number(width);
			const rows = height === undefined ? DEFAULT_ROWS : Number(height);
			if (!isValidDimension(width, columns))
				return { error: `@hex: width must be an integer from 1 to ${MAX_DIMENSION}.` };
			if (!isValidDimension(height, rows, MIN_ROWS))
				return { error: `@hex: height must be an integer from ${MIN_ROWS} to ${MAX_DIMENSION}.` };
			if (target.startsWith('&')) {
				if (!isMemoryAddress(target)) return { error: `@hex: invalid memory address '${target}'.` };
				const memory = resolveMemoryAddress(state, getCodeBlockMemoryScope(codeBlock), target)?.memory;
				if (!memory) return hasCurrentCompile() ? { error: `@hex: unknown memory address '${target}'.` } : undefined;
				return {
					source: { kind: 'memory', byteAddress: memory.byteAddress, byteLength: memory.elementByteLength },
					columns,
					rows,
				};
			}
			const config = resolveConfigSource(state, getDirectiveGroupPath(codeBlock), target);
			if (config?.pending) return undefined;
			if (!config) return { error: `@hex: unknown config path '${target}'.` };
			if (!(config.value instanceof Uint8Array)) return { error: `@hex: config '${target}' must be binary data.` };
			return { source: { kind: 'config', writable: config.writable, bytes: config.value }, columns, rows };
		};
		const refreshErrors = () => {
			const errors: CodeError[] = [];
			for (const codeBlock of walkProjectBlocks(state.project.rootLevel)) {
				for (const directive of matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'hex' }])) {
					const result = readEditor(codeBlock, directive);
					if (result && 'error' in result)
						errors.push({
							codeBlockId: codeBlock.creationIndex,
							projectPath: codeBlock.projectPath,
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
				const [target] = directive.args;
				const index = previous.findIndex(editor => editor.directive.args[0] === target);
				const retained = index === -1 ? undefined : previous.splice(index, 1)[0];
				const result = readEditor(codeBlock, directive);
				if (!result || 'error' in result) continue;
				const { source } = result;
				const byteLength = getByteLength(source);
				if (!byteLength) continue;
				const geometryChanged =
					!retained ||
					getByteLength(retained.source) !== byteLength ||
					retained.columns !== result.columns ||
					retained.rows !== result.rows;
				const configBytesChanged =
					source.kind === 'config' && retained?.source.kind === 'config' && source.bytes !== retained.source.bytes;
				const editor = retained ?? { focusTarget: Symbol('hex'), selected: 0, firstRow: 0 };
				const updated: HexEditorState = Object.assign(editor, { directive, ...result });
				if (geometryChanged) {
					selectByte(updated, updated.selected);
					refreshPresentation(codeBlock, updated);
				} else if (configBytesChanged) {
					updated.pendingDigit = undefined;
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
		const refreshView = () => {
			for (const codeBlock of state.project.activeLevel.blocks) prepareBlock(codeBlock);
		};
		const syncDirectives = ({ configChanged }: EditorLifecycleEvents['projectDirectivesChanged']) => {
			if (configChanged) refreshView();
			refreshErrors();
		};
		const syncCompilerResult = () => {
			if (pendingEditor?.source.kind === 'memory') {
				pendingEditor.pendingDigit = undefined;
				pendingEditor = undefined;
			}
			refreshView();
			refreshErrors();
		};
		events.on('projectDirectivesChanged', syncDirectives);
		store.subscribe('compiler.result', syncCompilerResult);
		const unsubscribe = layout.subscribe({
			request: ({ codeBlock }) => prepareBlock(codeBlock),
			settled: ({ codeBlock }) => {
				const widgets: HexWidget[] = [];
				const { vGrid, hGrid } = state.viewport;
				const x = (codeBlock.lineNumberColumnWidth + 2) * vGrid;
				const width = codeBlock.width - x;
				for (const [index, editor] of (editorsByBlock.get(codeBlock) ?? []).entries()) {
					const gap = contribution.getGap(codeBlock, index);
					if (gap) {
						widgets.push({
							editor,
							x,
							y: gap.startGridRow * hGrid,
							presentation: prepareHexPresentation(editor, state.viewport, width),
						});
					}
				}
				widgetsByBlock.set(codeBlock, widgets);
			},
		});
		const unregisterDrawer = renderRegistry.registerCodeBlockDrawer(({ draw, codeBlock, memoryViews }) => {
			for (const widget of widgetsByBlock.get(codeBlock) ?? []) {
				if (widget.editor.source.kind === 'memory' && !hasCurrentCompile()) continue;
				const focused =
					state.project.activeLevel.selectedBlock === codeBlock &&
					codeBlock.focus.kind === 'gap' &&
					codeBlock.focus.focusTarget === widget.editor.focusTarget;
				drawHexEditor(draw, widget, focused, memoryViews.uint8);
			}
		});
		refreshErrors();

		const commitByte = (codeBlock: EditorCodeBlock, editor: HexEditorState, value: number) => {
			const { source } = editor;
			if (source.kind === 'memory') {
				writeMemory?.({ byteAddress: source.byteAddress + editor.selected, valueType: 'uint8' }, value);
				return;
			}
			if (source.bytes[editor.selected] === value) return;
			const bytes = source.bytes.slice();
			bytes[editor.selected] = value;
			store.setConfigValue(getDirectiveGroupPath(codeBlock), editor.directive.args[0], bytes);
		};

		const onFocusChanged = () => {
			if (!pendingEditor) return;
			const focus = state.project.activeLevel.selectedBlock?.focus;
			if (focus?.kind === 'gap' && focus.focusTarget === pendingEditor.focusTarget) return;
			pendingEditor.pendingDigit = undefined;
			pendingEditor = undefined;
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
			if (state.editorMode !== 'edit' || !/^[0-9a-f]$/i.test(event.key)) return;
			const writable =
				editor.source.kind === 'config'
					? editor.source.writable
					: writeMemory && hasCurrentCompile() && !state.compiler.isCompiling;
			if (!writable) return;
			const digit = Number.parseInt(event.key, 16);
			if (editor.pendingDigit === undefined) {
				editor.pendingDigit = digit;
				pendingEditor = editor;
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
			const { firstRow } = editor;
			handleKey(editor, event);
			// A committed byte can settle layout synchronously, so refresh the current widget.
			if (editor.firstRow !== firstRow) refreshPresentation(event.codeBlock, editor);
		};

		let dragging: { block: EditorCodeBlock; editor: HexEditorState; grabOffset: number; lastY: number } | undefined;
		const scrollWidget = (block: EditorCodeBlock, { editor }: HexWidget, firstRow: number) => {
			const previousRow = editor.firstRow;
			scrollToRow(editor, firstRow);
			if (editor.firstRow !== previousRow) refreshPresentation(block, editor);
		};
		const dragScrollbar = (block: EditorCodeBlock, widget: HexWidget, y: number, grabOffset: number) => {
			const { rowHeight, scrollbar } = widget.presentation;
			if (scrollbar.travel === 0) return;
			const fraction = (y - rowHeight - grabOffset) / scrollbar.travel;
			scrollWidget(block, widget, Math.round(fraction * maxFirstRow(widget.editor)));
		};
		const onPointerDown = (event: CodeBlockPointerDownEvent) => {
			if (event.buttons !== 1) return;
			dragging = undefined;
			const block = event.codeBlock;
			const { vGrid } = state.viewport;
			const x = event.x - block.x + state.viewport.x;
			const y = event.y - block.y + state.viewport.y;
			const widget = widgetsByBlock
				.get(block)
				?.find(
					widget =>
						x >= widget.x &&
						x < widget.x + widget.presentation.width &&
						y >= widget.y &&
						y < widget.y + widget.presentation.height
				);
			if (!widget) return;
			const editor = widget.editor;
			claimGapFocus(store, block, editor.focusTarget);
			event.stopPropagation = true;
			const { columns, rowHeight, scrollbar, scrollbarX } = widget.presentation;
			const col = Math.floor((x - widget.x) / vGrid);
			const localY = y - widget.y;
			if (x - widget.x >= scrollbarX) {
				const { bottomButtonY, thumbTop, thumbHeight, travel } = scrollbar;
				if (localY < rowHeight || localY >= bottomButtonY) {
					scrollWidget(block, widget, editor.firstRow + (localY < rowHeight ? -1 : 1));
					return;
				}
				if (travel === 0) return;
				const onThumb = localY >= thumbTop && localY < thumbTop + thumbHeight;
				const grabOffset = onThumb ? localY - thumbTop : thumbHeight / 2;
				dragging = { block, editor, grabOffset, lastY: localY };
				if (!onThumb) dragScrollbar(block, widget, localY, grabOffset);
				return;
			}
			const byteColumn =
				col >= columns.hex && col < columns.hex + editor.columns * 3
					? Math.floor((col - columns.hex) / 3)
					: col >= columns.ascii && col < columns.ascii + editor.columns
						? col - columns.ascii
						: undefined;
			if (byteColumn !== undefined) {
				const index = (editor.firstRow + Math.floor(localY / rowHeight)) * editor.columns + byteColumn;
				if (index < getByteLength(editor.source)) {
					selectByte(editor, index);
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
					dragScrollbar(block, widget, localY, grabOffset);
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
			store.unsubscribe('compiler.result', syncCompilerResult);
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
	};
	return { id: 'hex-editor', setup };
}
