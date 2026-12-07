import type { EditorCodeBlock, ProjectLevel, State } from '../../index';

/** An opaque plugin-owned identity for a focusable control, independent of its position in a request list. */
export type GapFocusHandle = symbol;

/** Device-independent keyboard input delivered to the owner of the currently focused gap. */
export interface FocusedGapKeyDownEvent {
	codeBlock: EditorCodeBlock;
	focusTarget: GapFocusHandle;
	key: string;
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	/** Leave the widget, optionally continuing in a direction through the layout. No direction restores the source caret. */
	leaveFocus: (direction?: 'up' | 'down') => void;
}

export interface GapRequest {
	/** The source line immediately preceding this gap. */
	readonly sourceLineIndex: number;
	readonly heightInRows: number;
	/** Reuse the same handle across layout passes for the same widget. */
	readonly focusTarget?: GapFocusHandle;
}

/** A single contributed gap, in settled block-local grid coordinates. */
export interface LayoutGap extends GapRequest {
	/** Together with requestIndex, identifies the request within this editor and block. */
	readonly contributionId: number;
	readonly requestIndex: number;
	/** Visible display row preceding the gap. */
	readonly displayRow: number;
	/** First grid row occupied by this gap, including earlier requests on the same display row. */
	readonly startGridRow: number;
}

export interface CodeBlockLayoutContribution {
	readonly gaps: readonly GapRequest[];
	readonly minGridWidth?: number;
}

export interface EditorLayoutContribution {
	/**
	 * Publish this block's requests and return whether the contribution changed.
	 * Keep the submitted value, array and entries immutable. Publish a replacement to change layout.
	 */
	update: (codeBlock: EditorCodeBlock, value: CodeBlockLayoutContribution) => boolean;
	/** Resolve this contribution's request by its index in gaps. Hidden gaps have no geometry. */
	getGap: (codeBlock: EditorCodeBlock, requestIndex: number) => LayoutGap | undefined;
	remove: (codeBlock: EditorCodeBlock) => void;
	dispose: () => void;
}

export interface CodeBlockLayoutContext {
	codeBlock: EditorCodeBlock;
	state: State;
}

export interface CodeBlockLayoutSubscription {
	/** Derive requests from source and provisional geometry. May run repeatedly during settling. */
	request?: (context: CodeBlockLayoutContext) => void;
	/** Prepare drawing, hit-testing or focus from final geometry. Must not submit layout requests. */
	settled?: (context: CodeBlockLayoutContext) => void;
}

/** These blocks in one owning level have settled source/display rows, contributions, and positions. */
export interface CodeBlockLayoutsChangedEvent {
	level: ProjectLevel;
	codeBlocks: readonly EditorCodeBlock[];
}

export interface EditorLayoutRegistry {
	/** Same-line requests are ordered by order, then contribution registration and local request order. */
	createContribution: (options?: { order?: number }) => EditorLayoutContribution;
	/** Subscribe to either or both layout phases, including the current visible blocks immediately. */
	subscribe: (subscription: CodeBlockLayoutSubscription) => () => void;
	/** Request settled geometry for project blocks, including inactive levels. Requires an installed grid to settle synchronously. */
	refreshBlocks: (blocks: readonly EditorCodeBlock[]) => void;
}
