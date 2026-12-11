import type { ArgumentIdentifier, ArgumentLiteral } from './arguments';
import type { ProjectEntryExposureTarget } from './callableTargets';
import type { PlannedMemoryDeclaration } from './memory';

/** Project-level source instructions consumed before individual code blocks are tokenized. */
export const projectInstructions = {
	entry: { opener: 'entry', closer: 'entryEnd' },
	group: { opener: 'group', closer: 'groupEnd' },
	expose: 'expose',
	init: 'init',
	pass: 'pass',
	template: { opener: 'template', closer: 'templateEnd' },
} as const;

export const projectInstructionNames = [
	projectInstructions.entry.opener,
	projectInstructions.entry.closer,
	projectInstructions.group.opener,
	projectInstructions.group.closer,
	projectInstructions.expose,
	projectInstructions.init,
	projectInstructions.pass,
	projectInstructions.template.opener,
	projectInstructions.template.closer,
] as const;

export type ProjectInstructionName = (typeof projectInstructionNames)[number];

/** Stable identity shared by project actors and compiler diagnostics. */
export type ProjectBlockId = number;

/** Name of an entry local to one project scope. */
export type ProjectEntryName = string;

/** Resolved dispatcher input. Code generation consumes these identities and steps without resolving scope again. */
export interface ComposedEntry {
	id: string;
	exportName?: string;
	steps: Array<{ type: 'module' | 'entry'; id: string }>;
}

/** Human-readable name of one project group within its parent project. */
export type ProjectGroupName = string;

/** Canonical encoded path of a project group. The root project uses the empty path. */
export type ProjectGroupPath = string;

/** Canonical module identity shared by compiler results and project actors. */
export type ProjectModuleId = string;

/** Explicit name forwarding from an immediate parent project scope. The local name defaults to the parent name. */
export interface ProjectPassLine {
	readonly diagnosticSource: import('./diagnostics').DiagnosticSource;
	lineNumber: number;
	instruction: 'pass';
	readonly parentName: string;
	readonly localName: string;
}

/** Ordered namespace passes and their canonical parent relationship. */
export interface ProjectConstantNamespaceScope {
	groupPath: ProjectGroupPath;
	parentGroupPath: ProjectGroupPath;
	passes: ProjectPassLine[];
}

/** A default for group-local exposed scalar memory, using a number or immediate-parent memory address. */
export interface ProjectMemoryInitializerLine {
	readonly diagnosticSource: import('./diagnostics').DiagnosticSource;
	lineNumber: number;
	instruction: 'init';
	arguments: [
		Extract<ArgumentIdentifier, { referenceKind: 'memory-reference' }>,
		ArgumentLiteral | Extract<ArgumentIdentifier, { referenceKind: 'intermodular-reference' }>,
	];
}

/** Initializers and the project scopes used to resolve their destinations and address sources. */
export interface ProjectMemoryInitializerScope {
	groupPath: ProjectGroupPath;
	parentGroupPath: ProjectGroupPath;
	initializers: ProjectMemoryInitializerLine[];
}

/** Canonical path of the root project. */
export const ROOT_PROJECT_GROUP_PATH: ProjectGroupPath = '';

function encodeProjectPathSegment(segment: string): string {
	return encodeURIComponent(segment);
}

/** Returns the canonical path of a named child group. */
export function createChildProjectGroupPath(
	parentPath: ProjectGroupPath,
	groupName: ProjectGroupName
): ProjectGroupPath {
	const segment = encodeProjectPathSegment(groupName);
	return parentPath ? `${parentPath}/${segment}` : segment;
}

/** Returns the canonical identity of a module owned by the given group path. */
export function createProjectModuleId(groupPath: ProjectGroupPath, moduleName: string): ProjectModuleId {
	return groupPath ? `${groupPath}/${moduleName}` : moduleName;
}

/** Returns the canonical owning group path encoded in a module id. */
export function getProjectGroupPathFromModuleId(moduleId: ProjectModuleId): ProjectGroupPath {
	const separatorIndex = moduleId.lastIndexOf('/');
	return separatorIndex === -1 ? ROOT_PROJECT_GROUP_PATH : moduleId.slice(0, separatorIndex);
}

/** Source block fields shared by the canonical project collections. */
export interface ProjectBlock {
	readonly id: ProjectBlockId;
	readonly code: readonly string[];
}

/** Ordered executable block with required entry membership. */
export interface ProjectModuleBlock extends ProjectBlock {
	readonly type: 'module';
	readonly entry: ProjectEntryName;
}

/** Executable declarations in their shared order within one project scope. */
export type ProjectExecutableBlock = ProjectModuleBlock | ProjectGroupObjectModel;

/** Canonical immutable source shared by all 8f4e project actors. */
export interface ProjectObjectModel {
	/** Entry definitions local to this scope, including empty entries. */
	readonly entries: readonly ProjectEntryName[];
	/** Ordered modules and groups. A group expands recursively at its position in this sequence. */
	readonly execution: readonly ProjectExecutableBlock[];
	/** Hoisted callable signature blocks. */
	readonly signatures: readonly ProjectBlock[];
	/** Hoisted function blocks. */
	readonly functions: readonly ProjectBlock[];
	/** Hoisted constants blocks. */
	readonly constants: readonly ProjectBlock[];
	/** Ordered include declarations expanded privately by the compiler. */
	readonly includes: readonly ProjectBlock[];
	/** Non-compiling project note blocks. */
	readonly notes: readonly ProjectBlock[];
	/** Incomplete or unclassified blocks retained by live editors. */
	readonly unknown: readonly ProjectBlock[];
}

/** A group-owned public memory name backed by a direct module's memory item or a child group's exposure. */
export interface ProjectMemoryExposure {
	/** Zero-based row in the owning group's code, after nested blocks have been extracted. */
	readonly lineNumber: number;
	/** Public name used by the enclosing project. */
	readonly name: string;
	/** Source-level name of the direct child module or group that supplies the target memory item. */
	readonly targetModuleName: string;
	/** Source-level memory item or exposure name in the target module or group. */
	readonly targetMemoryName: string;
}

/** Canonical direct-module target of one public group memory alias. */
export interface ProjectMemoryAliasTarget {
	targetModuleId: ProjectModuleId;
	targetMemoryId: string;
}

/**
 * Compiler-internal lookup of public group memory names to canonical direct-module targets.
 * The outer key is the public group path used as an intermodule id; the inner key is the exposed memory name.
 */
export type ProjectMemoryAliasLookup = ReadonlyMap<ProjectGroupPath, ReadonlyMap<string, ProjectMemoryAliasTarget>>;

/** Resolves a structured intermodule reference through the group alias lookup when one exists. */
export function resolveProjectMemoryAlias(
	aliases: ProjectMemoryAliasLookup,
	targetModuleId: ProjectModuleId,
	targetMemoryId: string
): ProjectMemoryAliasTarget {
	return aliases.get(targetModuleId)?.get(targetMemoryId) ?? { targetModuleId, targetMemoryId };
}

/** Public callable alias to a local entry or a direct child group's exposed entry. */
export interface ProjectEntryExposure {
	readonly lineNumber: number;
	readonly name: string;
	readonly target: ProjectEntryExposureTarget;
}

/** Named child project owned by another project object model. */
export interface ProjectGroupObjectModel extends ProjectObjectModel {
	readonly type: 'group';
	readonly id: ProjectBlockId;
	readonly name: ProjectGroupName;
	/** Group wrapper and declarations, excluding recursively owned blocks. */
	readonly code: readonly string[];
	/** Entry in the parent scope that invokes this project's main entry. */
	readonly entry: ProjectEntryName;
	/** Ordered public entry aliases exposed to the enclosing project. */
	readonly entryExposures: readonly ProjectEntryExposure[];
	/** Ordered public memory aliases exposed to the enclosing project. */
	readonly exposures: readonly ProjectMemoryExposure[];
}

/** Creates an empty root or child project scope without introducing editor or compiler-stage policy. */
export function createProjectObjectModel(): ProjectObjectModel {
	return {
		entries: [],
		execution: [],
		signatures: [],
		functions: [],
		constants: [],
		includes: [],
		notes: [],
		unknown: [],
	};
}

/** Selects direct modules without changing their execution order. */
export function getProjectModules(project: ProjectObjectModel): ProjectModuleBlock[] {
	return project.execution.filter(block => block.type === 'module');
}

/** Selects direct child groups without changing their execution order. */
export function getProjectGroups(project: ProjectObjectModel): ProjectGroupObjectModel[] {
	return project.execution.filter(block => block.type === 'group');
}

/** Compiler-resolved group exposure backed directly by the target's planned memory declaration. */
export interface ResolvedProjectMemoryExposure extends ProjectMemoryExposure {
	groupPath: ProjectGroupPath;
	targetModuleId: ProjectModuleId;
	targetMemory: PlannedMemoryDeclaration;
}

/** Resolved exposures indexed by the canonical path of the group that owns them. */
export type ProjectMemoryExposuresByGroupPath = Record<ProjectGroupPath, ResolvedProjectMemoryExposure[]>;

/** Host callback used to load a function include referenced by a project. */
export type ProjectIncludeResolver = (includeId: string) => string | Promise<string | undefined> | undefined;

/** Compiler-resolved callable output belonging to a group instance. */
export interface ResolvedProjectEntryExposure extends ProjectEntryExposure {
	readonly groupPath: ProjectGroupPath;
	readonly targetEntryId: string;
}
export type ProjectEntryExposuresByGroupPath = Record<ProjectGroupPath, readonly ResolvedProjectEntryExposure[]>;
