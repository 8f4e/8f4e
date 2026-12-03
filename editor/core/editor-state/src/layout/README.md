# Block layout contributions

The independent `store.layout` service owns contributions and subscriptions. Plugins submit complete space/minimum-width
requests through `createContribution().update(block, value)` and subscribe using `layout.subscribe({ request, settled })`.
Request callbacks receive provisional geometry and may update their requests; unchanged values do not trigger another
calculation. Within a flush, core prepares the source display model and unconstrained width once per block and only
reapplies contributions on subsequent rounds. Once all requests settle, settled callbacks run once per affected block
to prepare geometry or focus and must not submit further requests. Core refreshes rendered text after both phases.
Core retains source-owned block facts separately from layout. Match live blocks with
`matchRuntimeDirectives(codeBlock.parsedDirectives, definitions)`. Core updates records on source changes and retains
unknown directives for late plugins. Raw-source parsing remains available
through `parseBlockDirectives` for incoming source and whole-project scans. Standalone and trailing directives share
the same syntax; matching preserves source context and normalizes aliases.

Each visible gap is a separate `LayoutGap` in `block.gaps`, ordered by its physical start row. Requests on the same
source line stack by contribution order (default `0`), then registration order and request index. A contribution uses
`getGap(block, requestIndex)` to retrieve its own calculated geometry; it returns `undefined` if the latest layout has no matching gap.
Core builds the identity lookup alongside the ordered gap array on every rebuild.
An optional plugin-owned `focusTarget` symbol follows the gap independently of its request index and does not change layout behavior.
Plugins use `startGridRow` and `heightInRows` for block-local drawing and hit testing. Source row conversions account
for all preceding gaps, and physical rows inside a gap resolve to its preceding display row.
