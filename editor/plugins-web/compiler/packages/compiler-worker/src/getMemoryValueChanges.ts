import type { MemoryDefaults, MemoryLayoutPlan } from '@8f4e/language-spec';
import compareObject from './compareObject';
import type { MemoryValueChange } from './memoryTypes';

export interface ProgramMemoryDefaults {
	memoryPlan: MemoryLayoutPlan;
	memoryDefaultsByModuleId: Record<string, MemoryDefaults>;
}

export default function getMemoryValueChanges(
	current: ProgramMemoryDefaults,
	previous: ProgramMemoryDefaults | undefined
): MemoryValueChange[] {
	const changes: MemoryValueChange[] = [];

	if (!previous) {
		return [];
	}

	for (const [id, plannedModule] of Object.entries(current.memoryPlan.modules)) {
		for (const memory of plannedModule.declarations) {
			const memoryDefault = current.memoryDefaultsByModuleId[id]![memory.id]!;
			const previousMemoryDefault = previous.memoryDefaultsByModuleId[id]![memory.id]!;
			const defaultValue = memoryDefault.value;
			const previousDefaultValue = previousMemoryDefault.value;

			if (typeof defaultValue === 'object' && typeof previousDefaultValue === 'object') {
				if (!compareObject(defaultValue, previousDefaultValue)) {
					changes.push({
						allocationUnitCount: memory.allocationUnitCount,
						allocationUnitAddress: memory.allocationUnitAddress,
						value: defaultValue,
						isInteger: memory.isInteger,
						isFloat64: memory.isFloat64,
						elementWordSize: memory.elementWordSize,
					});
				}
			} else {
				if (previousDefaultValue !== defaultValue) {
					changes.push({
						allocationUnitCount: memory.allocationUnitCount,
						allocationUnitAddress: memory.allocationUnitAddress,
						value: defaultValue,
						isInteger: memory.isInteger,
						isFloat64: memory.isFloat64,
						elementWordSize: memory.elementWordSize,
					});
				}
			}
		}
	}

	return changes;
}
