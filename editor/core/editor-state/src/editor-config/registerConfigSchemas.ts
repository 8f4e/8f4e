import type { EditorConfigSchemaContributionRegistry } from '@8f4e/editor-state-types';

export function isUnderConfigRoot(path: string, root: string): boolean {
	return path === root || path.startsWith(`${root}.`);
}

/** Keep ownership private and notify resolution only after a complete change. */
export function createConfigSchemaRegistry() {
	let schemas: EditorConfigSchemaContributionRegistry = {};

	const register = (contributions: EditorConfigSchemaContributionRegistry, onChange?: () => void): (() => void) => {
		const next = new Map(Object.entries(schemas));
		const registeredIds: string[] = [];
		for (const [id, contribution] of Object.entries(contributions)) {
			if (!contribution) continue;
			if (next.has(id)) throw new Error(`Editor config schema ID '${id}' is already registered`);
			for (const [ownerId, existing] of next) {
				if (
					existing &&
					(isUnderConfigRoot(contribution.root, existing.root) || isUnderConfigRoot(existing.root, contribution.root))
				) {
					throw new Error(
						`Cannot register editor config schema '${id}' for '${contribution.root}': it overlaps '${existing.root}', already owned by '${ownerId}'`
					);
				}
			}
			next.set(id, contribution);
			registeredIds.push(id);
		}
		if (registeredIds.length === 0) return () => {};
		schemas = Object.fromEntries(next);
		onChange?.();

		let registered = true;
		return () => {
			if (!registered) return;
			registered = false;
			const remaining = new Map(Object.entries(schemas));
			for (const id of registeredIds) remaining.delete(id);
			schemas = Object.fromEntries(remaining);
			onChange?.();
		};
	};

	return { getSchemas: () => schemas, register };
}
