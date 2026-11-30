import type { PreparedNumericRead } from '@8f4e/editor-state/memory';
import type { MemoryWriteTarget } from '@8f4e/editor-state-types';
export interface ButtonWidget {
	x: number;
	y: number;
	width: number;
	height: number;
	read: PreparedNumericRead;
	target: MemoryWriteTarget;
	offValue: number;
	onValue: number;
}
