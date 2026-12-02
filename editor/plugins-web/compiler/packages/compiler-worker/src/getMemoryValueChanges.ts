import type { CompileResult, MemoryDefaultValue, PlannedMemoryDeclaration } from '@8f4e/language-spec';

export type ProgramMemoryDefaults = Pick<CompileResult, 'memoryPlan' | 'memoryDefaultsByModuleId'>;

type MemoryValueChange = {
	declaration: PlannedMemoryDeclaration;
	value: MemoryDefaultValue;
};

function areDefaultValuesEqual(current: MemoryDefaultValue, previous: MemoryDefaultValue): boolean {
	if (typeof current === 'number' || typeof previous === 'number') {
		return current === previous;
	}

	const keys = Object.keys(current);
	return keys.length === Object.keys(previous).length && keys.every(key => current[key] === previous[key]);
}

export default function getMemoryValueChanges(
	current: ProgramMemoryDefaults,
	previous: ProgramMemoryDefaults
): MemoryValueChange[] {
	const changes: MemoryValueChange[] = [];

	for (const module of current.memoryPlan.moduleList) {
		for (const declaration of module.declarations) {
			const value = current.memoryDefaultsByModuleId[module.id]![declaration.id]!.value;
			const previousValue = previous.memoryDefaultsByModuleId[module.id]![declaration.id]!.value;
			if (!areDefaultValuesEqual(value, previousValue)) {
				changes.push({ declaration, value });
			}
		}
	}

	return changes;
}
