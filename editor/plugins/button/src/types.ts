import type { MemoryWriteTarget } from '@8f4e/editor-state-types';
export interface ButtonWidget {
	x: number;
	y: number;
	width: number;
	height: number;
	allocationUnitAddress: number;
	isInteger: boolean;
	target: MemoryWriteTarget;
	offValue: number;
	onValue: number;
}
