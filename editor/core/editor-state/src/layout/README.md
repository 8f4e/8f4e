# Block layout contributions

The independent `store.layout` service owns contributions and subscriptions. Plugins submit complete space/minimum-width
requests through `createContribution().update(block, value)` and subscribe to calculated blocks with `layout.subscribe`.
A subscription can update its own requests; unchanged values do not trigger another calculation. Core processes changed
requests synchronously and refreshes rendered text after layouts settle. Core retains source-owned block facts
separately from layout. Match live blocks with `matchRuntimeDirectives(codeBlock.parsedDirectives, definitions)`. Core updates
records on source changes and retains unknown directives for late plugins. Raw-source parsing remains available
through `parseBlockDirectives` for incoming source and whole-project scans. Standalone and trailing directives share
the same syntax; matching preserves source context and normalizes aliases.

Each visible gap is a separate `LayoutGap` in `block.gaps`, ordered by its physical start row. Requests on the same
source line stack by contribution order (default `0`), then registration order and request index. A contribution uses
`getGap(block, requestIndex)` to retrieve its own calculated geometry; it returns `undefined` if the latest layout has no matching gap.
Plugins use `startGridRow` and `heightInRows` for block-local drawing and hit testing. Source row conversions account
for all preceding gaps, and physical rows inside a gap resolve to its preceding display row.
