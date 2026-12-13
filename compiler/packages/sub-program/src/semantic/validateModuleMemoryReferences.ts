import { getError } from '@8f4e/compiler-diagnostics';
import type { Argument, ModuleAST, ProjectMemoryAliasLookup } from '@8f4e/language-spec';
import {
	ArgumentType,
	ErrorCode,
	isMemoryDeclarationLine,
	isReferenceSlotLine,
	resolveProjectMemoryAlias,
} from '@8f4e/language-spec';

/** Finds a reference to another module before expression evaluation replaces it with a literal. */
function findCrossModuleReference(
	argument: Argument | undefined,
	moduleId: string,
	memoryAliases: ProjectMemoryAliasLookup
): string | undefined {
	if (argument?.type === ArgumentType.COMPILE_TIME_EXPRESSION) {
		return (
			findCrossModuleReference(argument.left, moduleId, memoryAliases) ??
			findCrossModuleReference(argument.right, moduleId, memoryAliases)
		);
	}
	if (argument?.type !== ArgumentType.IDENTIFIER || argument.scope !== 'intermodule') return;
	const targetModuleId =
		'targetMemoryId' in argument
			? resolveProjectMemoryAlias(memoryAliases, argument.targetModuleId, argument.targetMemoryId).targetModuleId
			: argument.targetModuleId;
	if (targetModuleId !== 'this' && targetModuleId !== moduleId) {
		return argument.value;
	}
}

/** Requires modules to bind external memory in a declaration before using it as an operand. */
export function validateModuleMemoryReferences(
	modules: readonly ModuleAST[],
	memoryAliases: ProjectMemoryAliasLookup
): void {
	for (const module of modules) {
		for (const line of module.lines) {
			if (isMemoryDeclarationLine(line) || isReferenceSlotLine(line)) continue;
			for (const argument of line.arguments) {
				const reference = findCrossModuleReference(argument, module.id, memoryAliases);
				if (reference !== undefined) {
					throw getError(ErrorCode.DIRECT_INTERMODULAR_MEMORY_REFERENCE, line, {
						symbol: module.id,
						details: { identifier: reference },
					});
				}
			}
		}
	}
}
