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

/** The module or project scope in which a memory reference is evaluated. */
export type MemoryScope =
	| { kind: 'module'; moduleId: ProjectModuleId }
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
		return scope.kind === 'module' ? resolveModuleTarget(result, scope.moduleId, reference) : undefined;
	}

	const publicName = reference.slice(separator + 1);
	const referencedNamespace = reference.slice(0, separator);
	const projectPath = scope.kind === 'module' ? getProjectGroupPathFromModuleId(scope.moduleId) : scope.groupPath;
	const publicModuleId = referencedNamespace.includes('/')
		? referencedNamespace
		: createProjectModuleId(projectPath, referencedNamespace);
	const exposure = result.projectMemoryExposuresByGroupPath[publicModuleId]?.find(
		exposure => exposure.name === publicName
	);
	if (!exposure) return resolveModuleTarget(result, publicModuleId, publicName);

	return { publicModuleId, publicName, moduleId: exposure.targetModuleId, memory: exposure.targetMemory, exposure };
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
