import type { EditorPlugin } from '@8f4e/editor-core';
import { claimGapFocus, matchRuntimeDirectives, resolveConfigSource, walkProjectBlocks } from '@8f4e/editor-state';
import type {
	CodeBlockPointerDownEvent,
	CodeError,
	EditorCodeBlock,
	FocusedGapKeyDownEvent,
	InternalPointerEvent,
	ParsedDirectiveRecord,
} from '@8f4e/editor-state-types';
import { INPUT_LAYERS } from '@8f4e/editor-state-types';
import { drawHexEditor } from './draw';
import {
	COLUMNS,
	decodeBytes,
	encodeBytes,
	getColumns,
	type HexEditorState,
	maxFirstRow,
	ROWS,
	scrollToRow,
	selectByte,
} from './model';
import { type HexWidget, prepareHexPresentation } from './presentation';

type ResolvedHexEditor = { writable: boolean; sourceValue: string | Uint8Array; bytes: Uint8Array } | { error: string };

export const hexEditorPlugin: EditorPlugin = {
	id: 'hex-editor',
	setup: ({ store, events, layout, renderRegistry }) => {
		const state = store.getState();
		const editorsByBlock = new WeakMap<EditorCodeBlock, HexEditorState[]>();
		const widgetsByBlock = new WeakMap<EditorCodeBlock, HexWidget[]>();
		const contribution = layout.createContribution();
		const decoded = new Map<string, Uint8Array | undefined>();
		const refreshPresentation = (block: EditorCodeBlock, editor: HexEditorState) => {
			const widget = widgetsByBlock.get(block)?.find(widget => widget.editor === editor);
			if (widget) widget.presentation = prepareHexPresentation(editor, widget.presentation.width, state.viewport);
		};
		const readEditor = (
			codeBlock: EditorCodeBlock,
			directive: ParsedDirectiveRecord,
			retained?: HexEditorState
		): ResolvedHexEditor => {
			const [path] = directive.args;
			if (directive.args.length !== 1) return { error: '@hex requires a config path.' };
			const source = resolveConfigSource(state, codeBlock.childLevel?.path ?? codeBlock.projectPath, path);
			if (!source) return { error: `@hex: unknown config path '${path}'.` };
			const sourceValue = source.value;
			if (sourceValue instanceof Uint8Array) return { writable: source.writable, sourceValue, bytes: sourceValue };
			if (typeof sourceValue !== 'string')
				return { error: `@hex: config '${path}' must be a base64 string or binary data.` };
			if (!decoded.has(sourceValue))
				decoded.set(sourceValue, retained?.sourceValue === sourceValue ? retained.bytes : decodeBytes(sourceValue));
			const bytes = decoded.get(sourceValue);
			if (!bytes) return { error: `@hex: config '${path}' is not valid base64.` };
			return { writable: source.writable, sourceValue, bytes };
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
			if (JSON.stringify(state.codeErrors['hex-editor'] ?? []) !== JSON.stringify(errors))
				store.set('codeErrors.hex-editor', errors);
		};
		const prepareBlock = (codeBlock: EditorCodeBlock) => {
			const previous = [...(editorsByBlock.get(codeBlock) ?? [])];
			const editors: HexEditorState[] = [];
			for (const directive of matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name: 'hex' }])) {
				const [path] = directive.args;
				const index = previous.findIndex(editor => editor.directive.args[0] === path);
				const retained = index === -1 ? undefined : previous.splice(index, 1)[0];
				const result = readEditor(codeBlock, directive, retained);
				if ('error' in result || !result.bytes.length) continue;
				const { writable, sourceValue, bytes } = result;
				const changed = retained?.sourceValue !== sourceValue;
				const editor = retained ?? { focusTarget: Symbol('hex'), selected: 0, firstRow: 0 };
				const updated: HexEditorState = Object.assign(editor, { directive, writable, bytes, sourceValue });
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
					heightInRows: ROWS,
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
		const refreshConfig = () => {
			decoded.clear();
			for (const codeBlock of state.project.activeLevel.blocks) prepareBlock(codeBlock);
			refreshErrors();
		};
		store.subscribe('editorConfigSources', refreshConfig);
		store.subscribe('projectChange', refreshErrors);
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
							presentation: prepareHexPresentation(editor, codeBlock.width - x, state.viewport),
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
			store.setConfigValue(
				codeBlock.childLevel?.path ?? codeBlock.projectPath,
				editor.directive.args[0],
				typeof editor.sourceValue === 'string' ? encodeBytes(bytes) : bytes
			);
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
					selectByte(editor, selected - COLUMNS);
					return;
				case 'ArrowDown':
					selectByte(editor, selected + COLUMNS);
					return;
				case 'PageUp':
				case 'PageDown': {
					const delta = event.key === 'PageUp' ? -ROWS : ROWS;
					const firstRow = editor.firstRow + delta;
					selectByte(editor, selected + COLUMNS * delta);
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

		let dragging: { block: EditorCodeBlock; editor: HexEditorState; grabOffset: number } | undefined;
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
				const grabOffset = localY >= top && localY < top + height ? localY - top : height / 2;
				dragging = { block, editor, grabOffset };
				scroll(block, widget, localY, grabOffset);
				return;
			}
			const byteColumn =
				col >= columns.hex && col < columns.hex + COLUMNS * 3
					? Math.floor((col - columns.hex) / 3)
					: col >= columns.ascii && col < columns.ascii + COLUMNS
						? col - columns.ascii
						: undefined;
			if (byteColumn !== undefined) {
				const index = (editor.firstRow + Math.floor(localY / hGrid)) * COLUMNS + byteColumn;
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
			if (widget) scroll(block, widget, event.y - block.y + state.viewport.y - widget.y, grabOffset);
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
			store.unsubscribe('editorConfigSources', refreshConfig);
			store.unsubscribe('projectChange', refreshErrors);
			store.unsubscribe('project.activeLevel.selectedBlock.focus', onFocusChanged);
			events.off('focusedGapKeyDown', onKey);
			events.off('codeBlockPointerDown', onPointerDown);
			events.off('codeBlockPointerMove', onPointerMove);
			events.off('codeBlockPointerUp', onPointerUp);
			unregisterDrawer();
			unsubscribe();
			contribution.dispose();
			if (state.codeErrors['hex-editor'] !== undefined) {
				const errors = { ...state.codeErrors };
				delete errors['hex-editor'];
				store.set('codeErrors', errors);
			}
		};
	},
};
