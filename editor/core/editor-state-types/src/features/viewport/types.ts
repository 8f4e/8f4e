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

/** Initialize from a pixel origin. Until the first grid arrives, hold that origin in pixels. */
export function createViewport({ x, y, width, height, vGrid, hGrid }: Viewport): EditorViewport {
	const viewport: EditorViewport = {
		width,
		height,
		vGrid,
		hGrid,
		centerColumn: 0,
		centerRow: 0,
		get x() {
			return this.vGrid ? Math.round(this.centerColumn * this.vGrid - this.width / 2) : this.centerColumn;
		},
		set x(value) {
			this.centerColumn = this.vGrid ? (value + this.width / 2) / this.vGrid : value;
		},
		get y() {
			return this.hGrid ? Math.round(this.centerRow * this.hGrid - this.height / 2) : this.centerRow;
		},
		set y(value) {
			this.centerRow = this.hGrid ? (value + this.height / 2) / this.hGrid : value;
		},
	};
	viewport.x = x;
	viewport.y = y;
	return viewport;
}

/** Signed pixel deltas to add to the logical viewport position. */
export interface ViewportScrollEvent {
	deltaX: number;
	deltaY: number;
	/** An input layer may consume the scroll before the viewport pans. */
	stopPropagation: boolean;
}
