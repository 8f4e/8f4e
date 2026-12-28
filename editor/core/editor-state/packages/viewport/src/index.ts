import type { EditorViewport, Viewport } from '@8f4e/editor-state-types';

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
