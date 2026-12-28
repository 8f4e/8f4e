/**
 * Types for viewport feature - manages camera position and coordinate system conversions.
 */

/** The grid point at the center of a project level, including fractional cells. */
export interface ProjectViewport {
	centerColumn: number;
	centerRow: number;
}

/** Character-cell dimensions in pixels. Supplied grid sizes must be positive. */
export interface GridSize {
	vGrid: number;
	hGrid: number;
}

/** Pixel bounds used by drawing and hit testing. */
export interface Viewport extends GridSize {
	width: number;
	height: number;
	x: number;
	y: number;
}

/** The logical camera derives its pixel origin from the center and current dimensions. */
export type EditorViewport = Viewport & ProjectViewport;

/** Signed pixel deltas to add to the logical viewport position. */
export interface ViewportScrollEvent {
	deltaX: number;
	deltaY: number;
	/** An input layer may consume the scroll before the viewport pans. */
	stopPropagation: boolean;
}
