import type { State } from '@8f4e/editor-state-types';
import {
	createProjectModuleId,
	getProjectGroupPathFromModuleId,
	type PlannedMemoryDeclaration,
	type ProjectGroupPath,
	type ProjectModuleId,
	type ResolvedProjectMemoryExposure,
	type ResolvedReferenceSlot,
} from '@8f4e/language-spec';

/** The module, group block, or project scope in which a memory reference is evaluated. */
export type MemoryScope =
	| { kind: 'module'; moduleId: ProjectModuleId }
	| { kind: 'group'; groupPath: ProjectGroupPath }
	| { kind: 'project'; groupPath: ProjectGroupPath };

export interface ResolvedMemoryTarget {
	publicModuleId: string;
	publicName: string | undefined;
	moduleId: string;
	memory: PlannedMemoryDeclaration;
	exposure?: ResolvedProjectMemoryExposure;
	/** A fixed reference has no storage of its own; memory belongs to its target module. */
	reference?: ResolvedReferenceSlot;
}

/** Resolves a plain memory reference once for widgets, connectors, and environment bindings. */
export default function resolveMemoryTarget(
	state: Pick<State, 'compiler'>,
	scope: MemoryScope,
	reference: string | undefined
): ResolvedMemoryTarget | undefined {
	if (!reference) return;

	const { result } = state.compiler;
	const separator = reference.indexOf(':');
	if (separator === -1) {
		if (scope.kind === 'module') return resolveModuleTarget(result, scope.moduleId, reference);
		if (scope.kind === 'group') return resolveGroupExposure(result, scope.groupPath, reference);
		return;
	}

	const publicName = reference.slice(separator + 1);
	const referencedNamespace = reference.slice(0, separator);
	const projectPath = scope.kind === 'module' ? getProjectGroupPathFromModuleId(scope.moduleId) : scope.groupPath;
	const publicModuleId = referencedNamespace.includes('/')
		? referencedNamespace
		: createProjectModuleId(projectPath, referencedNamespace);

	return (
		resolveGroupExposure(result, publicModuleId, publicName) ?? resolveModuleTarget(result, publicModuleId, publicName)
	);
}

function resolveGroupExposure(
	{ projectMemoryExposuresByGroupPath }: State['compiler']['result'],
	groupPath: ProjectGroupPath,
	name: string
): ResolvedMemoryTarget | undefined {
	const exposure = projectMemoryExposuresByGroupPath[groupPath]?.find(exposure => exposure.name === name);
	if (!exposure) return;
	return {
		publicModuleId: groupPath,
		publicName: name,
		moduleId: exposure.targetModuleId,
		memory: exposure.targetMemory,
		exposure,
	};
}

function resolveModuleTarget(
	{ memoryPlan, compiledModules }: State['compiler']['result'],
	moduleId: ProjectModuleId,
	name: string
): ResolvedMemoryTarget | undefined {
	const memory = memoryPlan.modules[moduleId]?.memory[name];
	if (memory) return { publicModuleId: moduleId, publicName: name, moduleId, memory };

	const reference = compiledModules[moduleId]?.referenceSlots[name];
	if (!reference) return;
	return {
		publicModuleId: moduleId,
		publicName: name,
		moduleId: reference.targetModuleId,
		memory: reference.targetMemory,
		reference,
	};
}
