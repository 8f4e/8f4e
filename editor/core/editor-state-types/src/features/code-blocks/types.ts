/**
 * Types for code-blocks feature - manages code block entities, rendering, and interactions.
 */

import type {
	CompilerASTLine,
	DocumentBlockType,
	PlannedMemoryDeclaration,
	ProjectEntryExposure,
	ProjectEntryName,
	ProjectGroupPath,
	ProjectMemoryExposure,
} from '@8f4e/language-spec';
import type { Position } from '../../shared/types';
import type { CodeBlockDisplayModel } from './buildDisplayModel';
import type { GapFocusHandle, LayoutGap } from './layout';

/**
 * The type of an editor block, determined by structural ownership or document content markers.
 * - 'module': Contains module/moduleEnd markers (compiled to WASM)
 * - 'function': Contains function/functionEnd markers (compiled to WASM as reusable helper)
 * - 'constants': Contains constants/constantsEnd markers
 * - 'includes': Contains includes/includesEnd markers
 * - 'note': Contains note/noteEnd markers (editor-only notes, not compiled)
 * - 'group': Owns a child project level, even while its wrapper source is incomplete
 * - 'unknown': Mixed or incomplete markers, or no recognizable markers
 */
export type CodeBlockType = DocumentBlockType | 'group' | 'unknown';

export interface MemoryIdentifier {
	memory: PlannedMemoryDeclaration;
	showAddress: boolean;
	bufferPointer: number;
}

export type TypedValueKind = 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'float32' | 'float64';

/** A byte offset and its storage type in the current WebAssembly memory. */
export interface MemoryWriteTarget {
	byteAddress: number;
	valueType: TypedValueKind;
}

export type MemoryWriter = (target: MemoryWriteTarget, value: number) => void;

/** Raw source columns used to highlight a line's comment and its @ markers. */
export interface RuntimeDirectiveLinePresentation {
	/** First unquoted semicolon, or -1 when there is no comment. */
	readonly commentStart: number;
	/** The runtime directive marker, or marker-like words in prose and documentation comments. */
	readonly directiveMarkerPositions: readonly number[];
}

export interface CodeBlockSourceTokenLocation {
	/** Token text as produced by the instruction tokenizer. */
	readonly text: string;
	/** Zero-based physical source row containing the token. */
	readonly row: number;
	/** Zero-based token index within the physical row's instruction tokens. */
	readonly tokenIndex: number;
	/** True for the leading `-` marker of an argument-continuation row. */
	readonly isContinuationMarker: boolean;
}

export interface CodeBlockSourcePreparation {
	lines: Array<{ line: string; lineNumber: number }>;
	instructionLineBySourceLine: Array<number | undefined>;
	/** Physical token locations for each folded logical line, indexed by the owner row, in physical row order. */
	tokenLocationsBySourceLine: Array<readonly CodeBlockSourceTokenLocation[] | undefined>;
	parsedMemoryLineBySourceLine: Array<CompilerASTLine | undefined>;
	/** Comment and directive marker positions, indexed by zero-based raw source line. */
	directiveLines: readonly RuntimeDirectiveLinePresentation[];
}

/**
 * A single parsed directive record found in a code block's raw lines.
 * Core publishes the record and its arguments as immutable values.
 * Covers runtime directives (`; @name`).
 * Each directive begins on its own source line; subsequent @ tokens are arguments.
 */
export interface ParsedDirectiveRecord {
	/** Directive name (the word immediately after @). */
	readonly name: string;
	/** Whitespace-split arguments after the name; valid long-argument references are resolved in live editor records. */
	readonly args: readonly string[];
	/** Original labels for resolved long arguments, indexed by argument position; absent when none are resolved. */
	readonly longArgumentReferences?: readonly (string | undefined)[];
	/** Zero-based raw line index within the code block */
	readonly sourceLineIndex: number;
	/** True when the directive appears as a trailing inline comment on a non-directive line */
	readonly isTrailing: boolean;
}

export interface SourceCaret {
	kind: 'source';
	col: number;
	row: number;
	/** Block-local vertical position in pixels. */
	y: number;
}

export interface CodeBlockGapFocus {
	kind: 'gap';
	focusTarget: GapFocusHandle;
	/** The previous source caret's visual column, restored when returning to source. */
	visualColumn: number;
	/** Last resolved gap anchor, used if the gap is removed. */
	sourceLineIndex: number;
}

export type CodeBlockFocus = SourceCaret | CodeBlockGapFocus;

/**
 * Runtime source and logical layout data for a code block.
 * World-space positions are used for layout and interaction; web-ui derives its own per-frame rendering geometry.
 */
export interface EditorCodeBlock {
	width: number;
	height: number;
	/** Owned source, replaced through project transactions. */
	code: readonly string[];
	/** Logical source lines, physical-row ownership, and directive positions, refreshed whenever source changes. */
	sourcePreparation: CodeBlockSourcePreparation;
	/** Editor-owned source that can be inspected but not edited, moved, or deleted. */
	readonly readOnly?: boolean;
	/** Readonly tab stops for every raw source line. Rows may share a stop array. */
	tabStopsByLine: readonly (readonly number[])[];
	lineNumberColumnWidth: number;
	/** Source line of the first argument-free @hide directive, independent of selection and pixel layout. */
	hideAfterSourceLineIndex?: number;
	/** Logical rows currently presented by the editor, before render-only glyph resolution. */
	displayModel: CodeBlockDisplayModel;
	/** Independent visible gaps, ordered by their settled grid position. */
	gaps: readonly LayoutGap[];
	/** A source caret or a plugin-owned gap, never both. */
	focus: CodeBlockFocus;
	/** Human/source-facing block name derived from the block opener line. */
	name: string;
	/** Grid-space X coordinate (source of truth for horizontal position). Pixel X = gridX * vGrid */
	gridX: number;
	/** Grid-space Y coordinate (source of truth for vertical position). Pixel Y = gridY * hGrid */
	gridY: number;
	/** Pixel-space X coordinate, computed from gridX * vGrid (where vGrid = characterWidth) */
	x: number;
	/** Pixel-space Y coordinate, computed from gridY * hGrid (where hGrid = characterHeight) */
	y: number;
	/**
	 * Monotonically increasing index assigned when the code block is created.
	 * Used to maintain stable ordering for compiler module list.
	 * This is a runtime-only value and is NOT persisted.
	 */
	creationIndex: number;
	/**
	 * The settled editor block type. Structural group ownership takes precedence over source markers.
	 * Updated automatically when code changes.
	 */
	blockType: CodeBlockType;
	/**
	 * Execution entry name used by module and project-group blocks in the compiler export pipeline.
	 * This is separate from the visual `; @group` directive.
	 * Incomplete source may retain its last entry until it becomes a non-execution block.
	 */
	entry?: string;
	/** Canonical path of the project group that owns this block. */
	projectPath: ProjectGroupPath;
	/** Child project level owned by a language-level project-group block. */
	childLevel?: ProjectLevel;
	/** Current source declarations prepared for a project group, separate from accepted compiler targets. */
	projectMemoryExposures?: readonly ProjectMemoryExposure[];
	/** Explicit callable output declarations on this group. */
	projectEntryExposures?: readonly ProjectEntryExposure[];
	/**
	 * Parsed directive records derived from this block's code lines during the central update pass.
	 * Covers runtime directives (`; @name`).
	 * Replaced on source updates. Consumers can cache derived data by the identity of this core-owned list.
	 */
	parsedDirectives: readonly ParsedDirectiveRecord[];
}

/** World-space entry regions used for insertion and shared with presentation plugins. */
export interface EntryBounds {
	entryName: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

/** An editor-owned project level. Remembered views and selections live only in browser memory. */
export interface ProjectLevel {
	/** Local entry definitions, including empty entries. Replace the array when entries change. */
	entries: readonly ProjectEntryName[];
	path: ProjectGroupPath;
	blocks: EditorCodeBlock[];
	viewport?: Position;
	/** Selection for this level, retained while another level is visible. */
	selectedBlock?: EditorCodeBlock;
}

/** Live project tree, active level, selection and logical block interaction state. */
export type EditorProjectState = {
	/** Recursive project-tree root. */
	rootLevel: ProjectLevel;
	/** Current directive argument values indexed by their editable `[long:n]` labels, retained until project replacement. */
	longDirectiveArguments: ReadonlyMap<string, string>;
	/** Direct reference to the project level currently open in the editor. */
	activeLevel: ProjectLevel;
	/** Padded bounds of entries containing modules or project groups in the current level. */
	entryBounds: EntryBounds[];
	/**
	 * Monotonically increasing counter for assigning creationIndex to new code blocks.
	 * Incremented each time a new code block is created.
	 * This is a runtime-only value and is NOT persisted.
	 */
	nextCodeBlockCreationIndex: number;
	draggedCodeBlock?: EditorCodeBlock;
};
