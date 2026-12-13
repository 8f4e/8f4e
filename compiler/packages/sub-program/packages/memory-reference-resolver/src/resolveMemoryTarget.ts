import type { PlannedMemoryDeclaration, PlannedMemoryModule } from '@8f4e/language-spec';
import { resolveProjectMemoryAlias } from '@8f4e/language-spec';
import type { MemoryReferenceResolutionContext } from './context';

export type MemoryTargetRequest =
	| { scope: 'local'; targetMemoryId: string }
	| ({ scope: 'intermodule'; targetModuleId: string } & ({ targetMemoryId: string } | { targetMemoryIndex: number }));

export interface ResolvedMemoryTarget {
	targetModule: PlannedMemoryModule;
	targetMemory: PlannedMemoryDeclaration;
}

function resolveTargetModule(
	context: MemoryReferenceResolutionContext,
	target: MemoryTargetRequest
): PlannedMemoryModule | undefined {
	if (target.scope === 'local' || ('targetMemoryIndex' in target && target.targetModuleId === 'this')) {
		return context.currentModule;
	}
	if (context.localModuleOnly && target.targetModuleId !== context.currentModule?.id) return undefined;
	return context.memoryPlan.modules[target.targetModuleId];
}

/** Resolves parsed named or indexed selectors to their canonical backing module and declaration. */
export function resolveMemoryTarget(
	request: MemoryTargetRequest,
	context: MemoryReferenceResolutionContext
): ResolvedMemoryTarget | undefined {
	const target =
		request.scope === 'intermodule' && 'targetMemoryId' in request
			? {
					...request,
					...resolveProjectMemoryAlias(context.memoryAliases, request.targetModuleId, request.targetMemoryId),
				}
			: request;
	const targetModule = resolveTargetModule(context, target);
	if (!targetModule) return undefined;
	const targetMemory =
		'targetMemoryIndex' in target
			? targetModule.declarations[target.targetMemoryIndex]
			: targetModule.memory[target.targetMemoryId];
	return targetMemory ? { targetModule, targetMemory } : undefined;
}
