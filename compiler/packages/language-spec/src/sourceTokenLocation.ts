/** A physical source token that participates in a folded logical line. */
export interface SourceTokenLocation {
	/** Token text as produced by the instruction tokenizer. */
	readonly text: string;
	/** Zero-based physical source row containing the token. */
	readonly row: number;
	/** Zero-based token index within the physical row's instruction tokens. */
	readonly tokenIndex: number;
	/** True for the leading `-` marker of an argument-continuation row. */
	readonly isContinuationMarker: boolean;
}
