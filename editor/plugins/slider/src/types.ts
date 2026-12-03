import type { PreparedNumericRead } from '@8f4e/editor-state/memory';
import type { GapFocusHandle, MemoryWriteTarget } from '@8f4e/editor-state-types';
export interface Slider {
	/** Canonical owner of the backing declaration, including for exposed aliases. */
	moduleId: string;
	width: number;
	height: number;
	x: number;
	y: number;
	memoryName: string;
	target: MemoryWriteTarget;
	read: PreparedNumericRead;
	min: number;
	max: number;
	step?: number;
	focusTarget: GapFocusHandle;
}
