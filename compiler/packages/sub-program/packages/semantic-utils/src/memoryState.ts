import type { CompilationContext, MemoryLayoutPlan, ResolvedMemoryDeclaration } from '@8f4e/language-spec';

/** Creates an empty memory plan for contexts that do not compile module memory. */
export function createEmptyMemoryPlan(): MemoryLayoutPlan {
	return {
		modules: {},
		moduleList: [],
	};
}

/** Returns the active module's declaration with its resolved pointer metadata. */
export function getResolvedMemoryDeclaration(
	context: CompilationContext,
	memoryId: string
): ResolvedMemoryDeclaration | undefined {
	const module = context.currentPlannedModule;
	if (!module) return undefined;
	const declaration = module.memory[memoryId];
	if (!declaration) {
		return undefined;
	}

	const metadata = context.pointerMetadataByModuleId[module.id]?.[declaration.id];
	return {
		...declaration,
		...(metadata?.pointeeElementCount !== undefined ? { pointeeElementCount: metadata.pointeeElementCount } : {}),
	};
}
