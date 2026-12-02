import type { MemoryLayoutPlan, PlannedMemoryDeclaration } from '@8f4e/language-spec';

function didMemoryDeclarationChange(current: PlannedMemoryDeclaration, previous: PlannedMemoryDeclaration): boolean {
	return (
		current.name !== previous.name ||
		current.type !== previous.type ||
		current.numberOfElements !== previous.numberOfElements ||
		current.elementWordSize !== previous.elementWordSize ||
		current.byteAddress !== previous.byteAddress ||
		current.allocationUnitAddress !== previous.allocationUnitAddress ||
		current.allocationUnitCount !== previous.allocationUnitCount ||
		current.isInteger !== previous.isInteger ||
		current.isFloat64 !== previous.isFloat64 ||
		current.pointeeBaseType !== previous.pointeeBaseType ||
		current.pointerDepth !== previous.pointerDepth ||
		current.isUnsigned !== previous.isUnsigned
	);
}

function didMemoryStructureChange(
	current: readonly PlannedMemoryDeclaration[],
	previous: readonly PlannedMemoryDeclaration[]
): boolean {
	return (
		current.length !== previous.length ||
		current.some((declaration, index) => didMemoryDeclarationChange(declaration, previous[index]!))
	);
}

export default function didMemoryLayoutChange(current: MemoryLayoutPlan, previous?: MemoryLayoutPlan): boolean {
	if (!previous) {
		return true;
	}

	return (
		current.moduleList.length !== previous.moduleList.length ||
		current.moduleList.some((module, index) => {
			const previousModule = previous.moduleList[index]!;
			return (
				module.id !== previousModule.id ||
				module.allocationUnitCount !== previousModule.allocationUnitCount ||
				didMemoryStructureChange(module.declarations, previousModule.declarations)
			);
		})
	);
}
