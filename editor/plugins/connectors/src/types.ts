import type { PlannedMemoryDeclaration } from '@8f4e/language-spec';

/** Geometry and value calibration owned by one connectors plugin instance. */
export interface Input {
	kind?: 'callable';
	x: number;
	y: number;
}

export interface MemoryOutput {
	x: number;
	y: number;
	calibratedMax: number;
	calibratedMin: number;
	memory: PlannedMemoryDeclaration;
}

export type Output = MemoryOutput | { kind: 'callable'; x: number; y: number };

export interface ConnectorWidgets {
	inputs: Input[];
	outputs: Output[];
}
