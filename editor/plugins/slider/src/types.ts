import type { MemoryWriteTarget } from '@8f4e/editor-state-types';
export interface Slider {
	/** Canonical owner of the backing declaration, including for exposed aliases. */
	moduleId: string;
	width: number;
	height: number;
	x: number;
	y: number;
	memoryName: string;
	target: MemoryWriteTarget;
	elementByteSize: number;
	isInteger: boolean;
	min: number;
	max: number;
	step?: number;
}
