import type { PlannedMemoryDeclaration } from '@8f4e/language-spec';
import type { RuntimeMemoryInfo } from '../shared/types';

export interface RuntimeRunner {
	initialize(): void;
	runCycles(count: number): void;
	read(id: string): number | number[];
	readBytes(id: string): Uint8Array;
	write(id: string, value: number | number[]): void;
	writeBytes(id: string, bytes: Uint8Array): void;
}

export interface ResolvedMemoryReference {
	key: string;
	moduleId: string;
	memoryId: string;
	data: PlannedMemoryDeclaration;
}

export interface MemoryLookup {
	resolve(id: string): ResolvedMemoryReference;
}

export type CreateRuntimeRunnerOptions = Pick<RuntimeMemoryInfo, 'memoryPlan' | 'memoryImportLimits'> & {
	codeBuffer: Uint8Array;
};
