/** A direct child group's public callable port, before semantic target lookup. */
export interface ExposedEntryTarget {
	readonly kind: 'exposed-entry';
	readonly groupName: string;
	readonly publicName: string;
}

/** A function or local entry symbol, or a direct child's public entry. */
export type CallableTarget = { readonly kind: 'symbol'; readonly name: string } | ExposedEntryTarget;

/** An entry published by its owning group, directly or through a child group. */
export type ProjectEntryExposureTarget = { readonly kind: 'local-entry'; readonly name: string } | ExposedEntryTarget;
