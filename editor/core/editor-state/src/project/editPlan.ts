import type { EditorCodeBlock, ProjectEditPlan, ProjectLevel } from '@8f4e/editor-state-types';
import { supportsExecutionEntry } from './entries/supportsExecutionEntry';
import { isEnvironmentSource } from './generatedEnvironment';
import type { ProjectMembership } from './membership';
import { sameSource } from './mutation';
import { walkProjectLevels } from './tree';

/** A structural plan conflict detected before beginning a mutation. */
export class ProjectEditPlanError extends Error {
	constructor(
		public readonly code: 'detached_block' | 'detached_project' | 'deleted_block' | 'deleted_project',
		message: string
	) {
		super(message);
		this.name = 'ProjectEditPlanError';
	}
}

function collectDeletes(plan: ProjectEditPlan, membership: ProjectMembership) {
	const deletes = new Set(
		(plan.deletes ?? []).filter(block => !block.readOnly && membership.getOwner(block) !== undefined)
	);
	const removedLevels = new Set<ProjectLevel>();
	for (const block of deletes) {
		if (!block.childLevel) continue;
		for (const level of walkProjectLevels(block.childLevel)) removedLevels.add(level);
	}
	// Deleting a group already removes its descendants from the attached project.
	for (const block of deletes) {
		if (removedLevels.has(membership.getOwner(block)!)) deletes.delete(block);
	}
	return { deletes, removedLevels };
}

function validateTargets(
	updates: NonNullable<ProjectEditPlan['updates']>,
	inserts: NonNullable<ProjectEditPlan['inserts']>,
	deletes: ReadonlySet<EditorCodeBlock>,
	removedLevels: ReadonlySet<ProjectLevel>,
	membership: ProjectMembership
) {
	for (const { codeBlock } of updates) {
		const owner = membership.getOwner(codeBlock);
		if (!owner) throw new ProjectEditPlanError('detached_block', 'Cannot update a detached block');
		if (deletes.has(codeBlock) || removedLevels.has(owner)) {
			throw new ProjectEditPlanError('deleted_block', 'Cannot update a block being deleted');
		}
	}
	for (const { targetLevel } of inserts) {
		if (!membership.hasProject(targetLevel)) {
			throw new ProjectEditPlanError('detached_project', 'Cannot insert into a detached project level');
		}
		if (removedLevels.has(targetLevel)) {
			throw new ProjectEditPlanError('deleted_project', 'Cannot insert into a project group being deleted');
		}
	}
}

function collectUpdates(updates: NonNullable<ProjectEditPlan['updates']>) {
	// Combine repeated updates before comparing actual candidate source.
	const candidates = new Map<EditorCodeBlock, { code?: string[]; entry?: string }>();
	for (const { codeBlock, code, entry } of updates) {
		const update = candidates.get(codeBlock) ?? {};
		if (code !== undefined) update.code = [...code];
		if (entry !== undefined) update.entry = entry;
		candidates.set(codeBlock, update);
	}
	for (const [block, update] of candidates) {
		if (update.code && isEnvironmentSource(update.code)) {
			candidates.delete(block);
			continue;
		}
		if (update.code && sameSource(update.code, block.code)) delete update.code;
		if (update.code === undefined && !supportsExecutionEntry(block)) delete update.entry;
		if (update.entry === block.entry) delete update.entry;
		if (update.code === undefined && update.entry === undefined) candidates.delete(block);
	}
	return candidates;
}

/** Validate tree preconditions and combine requests without changing any live source. */
export function prepareEditPlan(plan: ProjectEditPlan, membership: ProjectMembership) {
	const requestedInserts = plan.inserts ?? [];
	const updates = (plan.updates ?? []).filter(({ codeBlock }) => !codeBlock.readOnly);
	const { deletes, removedLevels } = collectDeletes(plan, membership);
	validateTargets(updates, requestedInserts, deletes, removedLevels, membership);
	// Generated blocks exclusively own each scope's constants env namespace.
	const inserts = requestedInserts.filter(({ source }) => !isEnvironmentSource(source.code));
	return { candidates: collectUpdates(updates), inserts, deletes, removedLevels };
}

export type PreparedEditPlan = ReturnType<typeof prepareEditPlan>;
