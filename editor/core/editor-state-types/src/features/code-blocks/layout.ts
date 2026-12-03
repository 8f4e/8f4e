import type { EditorCodeBlock, ProjectLevel, State } from '../../index';

export interface VerticalSpaceAfterSourceLine {
	sourceLineIndex: number;
	heightInRows: number;
}

/** A single contributed gap, in settled block-local grid coordinates. */
export interface LayoutGap extends Readonly<VerticalSpaceAfterSourceLine> {
	/** Together with requestIndex, identifies the request within this editor and block. */
	readonly contributionId: number;
	readonly requestIndex: number;
	/** Visible display row preceding the gap. */
	readonly displayRow: number;
	/** First grid row occupied by this gap, including earlier requests on the same display row. */
	readonly startGridRow: number;
}

export interface CodeBlockLayoutContribution {
	verticalSpaceAfterSourceLine: readonly VerticalSpaceAfterSourceLine[];
	minGridWidth?: number;
}

export interface EditorLayoutContribution {
	update: (codeBlock: EditorCodeBlock, value: CodeBlockLayoutContribution) => void;
	/** Resolve this contribution's request by its index in verticalSpaceAfterSourceLine. Hidden gaps have no geometry. */
	getGap: (codeBlock: EditorCodeBlock, requestIndex: number) => LayoutGap | undefined;
	remove: (codeBlock: EditorCodeBlock) => void;
	dispose: () => void;
}

export interface CodeBlockLayoutContext {
	codeBlock: EditorCodeBlock;
	state: State;
}

/** These blocks in one owning level have settled source/display rows, contributions, and positions. */
export interface CodeBlockLayoutsChangedEvent {
	level: ProjectLevel;
	codeBlocks: readonly EditorCodeBlock[];
}

export interface EditorLayoutRegistry {
	/** Same-line requests are ordered by order, then contribution registration and local request order. */
	createContribution: (options?: { order?: number }) => EditorLayoutContribution;
	/** Subscribe to calculated block layout, including the current visible blocks immediately. */
	subscribe: (listener: (context: CodeBlockLayoutContext) => void) => () => void;
}
