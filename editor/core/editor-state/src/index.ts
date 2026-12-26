export { formatKnownStackValue } from './compiler-metadata/formatKnownStackValue';
export { type CallablePort, getCallablePorts } from './compiler-metadata/getCallablePorts';
export { default as getCodeBlockModuleId } from './compiler-metadata/getCodeBlockModuleId';
export { getCompiledFunctionForCodeBlock } from './compiler-metadata/getCompiledFunctionForCodeBlock';
export { getCompiledModuleForCodeBlock } from './compiler-metadata/getCompiledModuleForCodeBlock';
export {
	type CurrentCompiledLine,
	getCurrentCompiledLineForCodeBlock,
} from './compiler-metadata/getCurrentCompiledLineForCodeBlock';
export { getStackOperandProducerRows } from './compiler-metadata/getStackOperandProducerRows';
export { projectCompilerResult } from './compiler-metadata/projectCompilerResult';
export { createCodeErrorContribution } from './diagnostics/createCodeErrorContribution';
export { default as getCodeBlockErrors, findCodeErrorLocation } from './diagnostics/getCodeBlockErrors';
export { error as logError, log as logMessage } from './diagnostics/logging';
export { matchRuntimeDirectives } from './directives/directiveRecords';
export {
	removeDirective,
	upsertDirective,
} from './directives/editing/index';
export { parseBlockDirectives } from './directives/parseBlockDirectives';
export {
	isMemoryAddress,
	isMemoryId,
	isMemoryTarget,
	isPointerSource,
	parseElementCount,
	parseFiniteNumber,
	parseInteger,
} from './directives/runtimeDirectiveArgumentTypes';
export { default as getExportBaseName } from './editor-config/getExportBaseName';
export { resolveConfigSource } from './editor-config/resolveConfigSource';
export { resolveConfigValue } from './editor-config/resolveConfigValue';
export { resolveSchemaConfigRoot } from './editor-config/schemaValidator';
export type { EditorStateStore } from './initializeEditorState';
export { default } from './initializeEditorState';
export type { ResolveCodeBlockDragTargetsEvent } from './input/blockDragging';
export {
	jumpToCodeBlock,
	navigateToCodeBlockInDirection,
} from './input/blockNavigation';
export { default as findClosestCodeBlockInDirection } from './input/findClosestCodeBlockInDirection';
export { claimGapFocus, dispatchFocusedGapKeyDown, getFocusedGap, tryEnterGapFocus } from './input/gapFocus';
export { setSourceCaret } from './layout/sourceCaret';
export { subscribeToBlockPreparation } from './layout/subscribeToBlockPreparation';
export { clampSourcePosition } from './layout/text-geometry/clampSourcePosition';
export { default as displayRowToGridRow } from './layout/text-geometry/displayRowToGridRow';
export {
	getRawIndexForVisualColumn,
	getTabAdvance,
	getTabStopsByLine,
	getVisualColumnForRawIndex,
	getVisualLineWidth,
} from './layout/text-geometry/tabLayout';
export { default as wrapText } from './layout/text-geometry/wrapText';
export { default as getCodeBlockNameFromSource } from './project/blocks/getCodeBlockNameFromSource';
export { default as getCodeBlockTypeFromSource } from './project/blocks/getCodeBlockTypeFromSource';
export { isProjectGroupCodeBlock } from './project/blocks/isProjectGroupCodeBlock';
export { default as setSkipExecution } from './project/blocks/setSkipExecution';
export type {
	EditorEdit,
	EditorEditingHandle,
	EditorEditResult,
	EditorNavigationHandle,
} from './project/commandApi';
export { createEditorCommandApi, EditorEditingError, getEditorBlockId } from './project/commandApi';
export { deleteCodeBlocks } from './project/deleteCodeBlocks';
export { EMPTY_DEFAULT_PROJECT } from './project/emptyDefaultProject';
export { supportsExecutionEntry } from './project/entries/supportsExecutionEntry';
export { insertCodeBlock } from './project/insertCodeBlock';
export { insertCodeBlocks } from './project/insertCodeBlocks';
export { applyCodeBlockSourceEdits } from './project/replaceBlockSources';
export { type SerializedCodeBlock, serializeCodeBlocks } from './project/serialization/codeBlockSerialization';
export { default as serializeProjectLevel } from './project/serialization/serializeProjectLevel';
export { default as serializeToProject } from './project/serialization/serializeToProject';
export { sameProjectSnapshot } from './project/snapshots';
export { findParentProjectLevel, getDirectiveGroupPath, walkProjectBlocks, walkProjectLevels } from './project/tree';
export type { CodeBlockBounds } from './viewport/centerViewportOnCodeBlock';
export { default as centerViewportOnCodeBlock } from './viewport/centerViewportOnCodeBlock';
export { markGridSizePending, setGridSize, settleGridSize } from './viewport/gridSize';
export { default as updateViewport } from './viewport/updateViewport';
