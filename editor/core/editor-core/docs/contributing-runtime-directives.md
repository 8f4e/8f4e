# Contributing Runtime Directives

This document describes how to add or refactor code-block-local runtime directive handlers in the editor codebase.

For user-facing runtime directive syntax and semantics, see [runtime-directives.md](./runtime-directives.md).

## Goal

Runtime directives should be interpreted by the feature they affect.

That means each directive should keep its:

- argument interpretation
- derived feature data
- directive-specific tests

in its owning core feature or optional plugin package. Layout requests and geometry subscriptions use the separate layout service.

The shared syntax parser stays generic. Core prepares source-owned facts such as disabling, folding, position, and
tab stops. Optional features interpret their own directives and keep their derived data and layout requests private.

This document is specifically about code-block directives. Core resolves `@config` and `@mode` separately over
the complete project tree using the cached records; configuration schemas still belong to their owning features.
The initial mode is applied only when replacing the project.

## Architecture Overview

There are three distinct concerns that must stay separate:

**Directive semantics** — what a directive means:
- parsing directive arguments
- deriving core source metadata or plugin-owned feature state
- owned by the core feature or optional plugin that consumes the directive

**Layout** — space, dimensions, and widget geometry:
- independent contribution values and layout subscriptions
- core layout service plus plugin-owned interpretation and geometry

**Directive editing** — how directive source lines are rewritten:
- inserting, removing, or updating directive lines in code
- canonicalizing directive placement
- owned by the shared `directives/editing/` feature

## Directory Layout

Core directive helpers live under:

`editor/core/editor-state/src/directives/block/`

Shared directive editing primitives live under:

`editor/core/editor-state/src/directives/editing/`

Typical structure:

```txt
directives/
  directiveRecords.ts
  parseBlockDirectives.ts
  parseDirectiveLineRecord.ts
  block/
    positionDirective.ts
    positionDirective.test.ts
    upsertPositionDirective.ts
    upsertPositionDirective.test.ts
  editing/
    index.ts
    removeDirective.ts
    rewriteDirectives.ts
    upsertDirective.ts
    replaceDirectiveArguments.ts
```

Core prepares block metadata in `editor/core/editor-state/src/project/blocks/refreshSourceMetadata.ts`.
It uses the tokenizer's quote-aware comment boundary to prepare directive records and cache comment and marker
positions for syntax highlighting. Layout and rendering reuse those positions rather than scanning comments again.
Keep directive interpretation with the owning feature. Shared source rewriting primitives belong in `directives/editing/`.

Optional directive interpretation belongs in editor plugin packages. Generic parsing remains in core. Plugins can
use `matchRuntimeDirectives(codeBlock.parsedDirectives, [{ name, aliases }])` to select their directives.
Core publishes immutable lists, records and argument arrays, replacing the list when source changes. Plugins can use
the identity of the core-owned list to cache their interpretation. The matcher reuses records with canonical names,
normalizes aliases, and preserves source order, duplicates, and source context
(`sourceLineIndex` and `isTrailing`). It does not scan source or interpret feature arguments.

Live records resolve long argument references automatically, so plugins receive the current values even when the
editable `code` contains only a `[long:n]` reference. The matcher excludes records containing unresolved references;
core reports those errors while keeping the original source and cached records editable. Use
`projectTransactions.setDirectiveArguments` when editing an argument; it resolves the storage representation internally.
The bucket remains available until project replacement.
Manual source editing does not automatically allocate new references.

Use `parseBlockDirectives(code)` for source that has not entered the editor, such as incoming modules, clipboard
batches, or the lazy loader's whole-project snapshot. Live-block consumers must reuse `parsedDirectives`.
Plugins can consume cached records from their project-change or layout subscriptions.

## Directive and Layout Flow

1. Core parses source into cached records when preparing or changing source and derives folding, position, and tab
   stops from those records.
2. Core calculates dimensions, display rows, source-line gaps, and cursor coordinates using the retained facts,
   current selection, and independent layout requests. It does not reparse source.
3. Request subscribers receive provisional geometry and current state. A plugin reads directives or other inputs and
   updates its requests. Changed requests trigger recalculation; unchanged requests do nothing.
4. Once all requests settle, settled subscribers derive private widget geometry once per affected block. Core then
   emits `codeBlockLayoutsChanged`, which the code-rendering plugin uses to refresh prepared text.

The layout service works independently of directives. A plugin without any directive can use it, for example to
reserve space after asynchronously loaded data arrives.

## Shared Directive Editing Primitives

Use the helpers in `directives/editing/` whenever you need to rewrite directive source lines. From a file in `directives/block/`:

```ts
import { removeDirective, upsertDirective } from '../editing';
```

### `removeDirective(code, name)`

Removes every matching directive and its continuation lines, preserving other directives and any instruction before
a trailing comment.

```ts
// Remove all ; @group lines
code = removeDirective(code, 'group');
```

### `upsertDirective(code, name, args?)`

Ensures exactly one directive line with the given name exists, placed after the first line (block declaration). If the directive already exists, it is replaced.

```ts
// Insert or update ; @pos 10 20
code = upsertDirective(code, 'pos', ['10', '20']);

// Insert ; @hide (no args)
code = upsertDirective(code, 'hide');
```

### `projectTransactions.setDirectiveArguments(edits, options?)`

Edit specific arguments of current directive records. Each edit supplies its block, directive, argument index and
replacement token. Omit `value` to remove an argument, or use the index at the end to append. The service
automatically compacts new arguments longer than 64 characters, using the same threshold as project loading.

```ts
store.projectTransactions.setDirectiveArguments([
  { codeBlock, directive, argumentIndex: 1, value: newValue },
]);
```

The service edits inline tokens as source and edits existing references in place, even if a replacement becomes short, refreshing every directive that
uses the reference. Reference-only updates publish `longArgument` changes that are persisted but excluded from
undo/redo and do not invalidate compilation. Inline edits, including creation of new references, follow ordinary
source history and compilation invalidation. The caller owns edit-mode
policy and argument interpretation; pass all edits in one batch for a single settled project change.

For a resolved config value, `resolveConfigSource(state, groupPath, path)` returns its value, provider ID, source
location and `writable` capability. It follows the same scope and last-valid-entry precedence as config resolution.
Determine the effective group of a block's directives with `getDirectiveGroupPath(block)`: directives on a group
declaration belong to that group, while all other blocks use their owning group.
Observe `state.editorConfigSources` for source or value changes, including changes to the winning provider when values agree.
Read a config value without its provider metadata using `resolveConfigValue(state, groupPath, path)`. Both helpers
look up an exact leaf path (such as `bin.kick`), not an entire object or subtree. They resolve the owning group or
the global path without inheriting parent-group values.

Plugins depending on both project directives and resolved configuration should subscribe to
`events.on('projectDirectivesChanged', handler)` instead of separately observing project and config changes.
The handler receives `{ sourceChanged, configChanged }` after authored source metadata and configuration are current.
It also runs for effective provider-only changes, without any authored edit. Synchronous contributions such as
environment constants settle before `state.projectChange` and compiler input publication. A consumer that requests a
further config resolution can cause another notification if the effective configuration changes again.
Configuration changes do not invalidate layout by themselves; features whose layout depends on config update their
own layout contributions in response.

For work scoped to the visible level, also observe `projectLevelNavigated`. Core emits it after group navigation
switches to the destination level and before placing its viewport. Project edits, restoration and replacement
publish settled source and configuration through `projectDirectivesChanged`.

Consumers that edit config call `store.setConfigValue(groupPath, path, value)`. The configuration service routes the
write to the winning provider. It returns false for a missing, read-only or unchanged value. Consumers do not edit the
provider's source directly: the `@config` plugin implements its own write-back through `setDirectiveArguments`.

For source transformations such as inserting or removing entire directives, apply replacement source through the
public state helper once the action has checked edit mode:

```ts
store.projectTransactions.apply({ updates: [{ codeBlock, code }] });
```

Pass all changed owners in one batch. The helper refreshes blocks and publishes one completed project change.
It invalidates compilation for directive edits and source-line changes; only in-place changes to ordinary comment
text are exempt. Empty and unchanged batches are no-ops.

## Shared Types

`ParsedDirectiveRecord` and `EditorCodeBlock` are defined in `editor/core/editor-state-types/src/features/code-blocks/types.ts`.

Core stores source-owned facts on `EditorCodeBlock`, including `hideAfterSourceLineIndex`.
The display model, containing visible rows and their mappings to source lines, is built separately during layout.
Layout types live separately in
`editor-state-types/src/features/code-blocks/layout.ts`: `CodeBlockLayoutContribution`, `EditorLayoutContribution`,
`CodeBlockLayoutContext`, `LayoutGap`, and `EditorLayoutRegistry`. Keep feature-specific widget models private to their plugins.

## Adding a New Directive

Add interpretation in the package that owns the feature:

1. Select cached records with `matchRuntimeDirectives` and interpret their arguments.
2. Keep the derived feature data private and use the layout service if the feature needs space or geometry.
3. Add tests alongside the feature.
4. Update the user-facing docs in [runtime-directives.md](./runtime-directives.md).

Core-owned source semantics belong in the source metadata preparation path; more involved interpretation can use
helpers under `directives/block/`.

If you are adding project-level settings owned by an extension or runtime, prefer a schema-backed `@config` root
registered through `store.registerConfigSchemas({ id: { root, schema } })` instead of adding a new `~` directive.
The first registration owns its root and descendants. Duplicate IDs and overlapping roots are rejected.
Root names can be dotted paths; reads and authored values use the same path segments. Object schemas must declare
their supported descendant properties, or supply a typed `additionalProperties` schema for open maps. Undeclared
paths are reported as unknown rather than stored as unvalidated strings.
Each path is either an object namespace or a leaf; `anyOf` describes alternative leaf types such as number or string.
Register a plugin's schemas during setup and use the returned function to release them on disposal.
The editor registers built-in schemas during setup before host and plugin contributions, using the same rule.
Editor-state keeps the schema registry private; consumers read global resolved values in `state.editorConfig`.
A schema can opt into owner-local configuration with `scope: 'group'`. Its effective values and source records are
stored in `state.editorConfigSources.byGroupPath` for each canonical project group path (including the empty root path).
The map is sparse: a group with no overrides has no entry. Read leaf values using `resolveConfigValue` or their source
records using `resolveConfigSource`. Missing group leaves stay absent; the owning feature can supply its own defaults.
Group declaration directives belong to that group. Consumers should resolve group-local memory targets using
their owning scope.

The `@config` directive is itself an eager plugin in the default compositions. Other producers can register a
configuration provider with `store.registerConfigProvider(id, provider)`. A provider synchronously collects values
from each source block's cached directive records, returns the config path, raw value and source-line index, and
supplies a diagnostic label for schema validation. Provider diagnostics contain a message and source-line index;
the resolver attaches the owning block ID. The generic resolver combines contributions in spatial and
source-line order, validates them against registered schemas and retains the winning provider. An optional `write`
method makes its values editable; a provider without one is read-only. The registration's `refresh` method re-resolves
data that changes independently of source, while `dispose` removes the provider. Neither the core nor a config
consumer needs to understand a provider's directive syntax or persistence rules.

For a declared binary value awaiting bytes, return `{ path, sourceLineIndex, pending: true }` in
the provider's entries. A pending declaration follows normal scope and precedence rules.
`resolveConfigSource` reports `pending: true` and `writable: false`, while `resolveConfigValue` returns
`undefined`. When the bytes arrive, return the value and call `refresh()`. An empty byte array is a
resolved value with length zero.

For global schemas, `resolveSchemaConfigRoot(contribution, state.editorConfig, state)` merges defaults and resolves
fields with `format: 'memory-address'` to compiled word addresses. Group-scoped leaves retain their normalized values
for consumers to interpret in the owning scope. When a config directive
appears in a module block, memory-formatted values can use a local memory name; the config parser normalizes it to
`module:memory` before consumers receive the resolved configuration.

If you need to insert or update the directive in source code (e.g., from an effect or action), use the `directives/editing/` helpers rather than writing inline regex logic.

## Parsing

Directive syntax parsing is centralized.

The shared parser in:

- `editor/core/editor-state/src/directives/directiveRecords.ts`

handles the common syntax:

```txt
; @directiveName argument1 argument2 ...
; @otherDirective
int value 0 ; @directiveName argument1
```

Shared syntax utilities parse at most one directive record per source line. Every token after its name is an
argument, even if it looks like another directive. Use separate source lines for additional directives.

Standalone and trailing comments share the same syntax for every directive. Placement is never an opt-in rule.
Plugins may use source context for feature-specific interpretation, such as inferring a watch target from a declaration.
Directives should not re-parse their own comment syntax.

Use the shared argument validators in
`editor/core/editor-state/src/directives/runtimeDirectiveArgumentTypes.ts` for the
canonical memory-id, memory-address, pointer-source, numeric, and element-count forms. This keeps argument contracts
consistent across directives instead of accepting ad hoc string variants in individual directive files.

Directive semantic files should only:

- interpret `args`
- derive typed directive data
- derive block/display semantics or use the separate layout service for widget requests and geometry

If a directive needs more context than a single line, keep that extra derivation logic with its owning feature.

## Core-Owned Source Facts

Core derives required block metadata, such as the folding location for `@hide`, directly from cached records during
source preparation.

Layout uses the retained folding location and current selection to prepare display rows. Plugin-owned display
features use the independent layout service and their own prepared drawing data.

## Layout Contributions and Subscriptions

A plugin receives `layout` in its setup context. Create an owner for requests and update a complete per-block value:

```ts
const contribution = layout.createContribution();
contribution.update(codeBlock, {
  gaps: [{ sourceLineIndex: 2, heightInRows: 2 }],
  minGridWidth: 40,
});
```

The layout service retains the submitted value. Keep the contribution, its gap array and each request immutable
after an update. Publish a replacement to change geometry.

Source lines are zero-based; heights use editor rows and widths use editor columns. Gaps after the same line remain
independent and are stacked by contribution order, then registration and request order. Minimum widths combine by maximum.
Core maps source lines to display rows and skips hidden lines. Resolve a request using
`contribution.getGap(codeBlock, requestIndex)`, which returns a visible `LayoutGap` or `undefined`; multiply
`startGridRow` and `heightInRows` by the vertical grid size for block-local geometry. Use the same settled geometry
for drawing and hit testing rather than calculating offsets in the plugin.
`remove(codeBlock)` clears one block and `dispose()` removes all requests belonging to that owner.

Subscribe with `layout.subscribe({ request, settled })`. Both callbacks receive `{ codeBlock, state }`; either may be
omitted. Request callbacks run during layout calculation and can replace their requests. Settled callbacks run once
after all requests settle, including source, font, selection and contribution changes. Match records through
`matchRuntimeDirectives` if your feature uses directives; other features can derive requests from different inputs.

An unchanged request is a no-op; changed values cause another calculation before settled callbacks. Keep geometry
in a private map shared by drawing and hit testing, and do not submit new requests in the settled callback. An optional
`focusTarget` symbol identifies a plugin-owned widget independently of request order; reuse it across layout passes.
The keyboard input bridge visits that gap in either editor mode, setting `codeBlock.focus` to a gap focus with its handle.
If the widget is only focusable in one mode, update its contribution to omit the handle in the other mode. Listen to
`focusedGapKeyDown`, match the handle, and use `event.leaveFocus()` when the feature decides to return to source;
passing `'up'` or `'down'` continues navigation in that direction. There is no automatic keyboard exit for an
unhandled key. Code rendering draws the shared focus background for the entire gap, so widget plugins do not need
to draw their own focus highlights.
To claim focus from a pointer interaction, call `claimGapFocus(store, codeBlock, focusTarget)` from
`@8f4e/editor-state`. It selects the block and replaces source focus with gap focus. The widget owns any internal
caret; the editor saves only the previous visual column for restoring source focus.
Coordinates are relative to the
block; viewport placement remains core-owned. Unsubscribe before disposing requests so callbacks cannot resubmit them.
Plugins own every subscription and contribution disposer. Layout changes do not edit source or trigger compilation.

## Testing

Test core source facts through `refreshBlockSourceMetadata` and source transactions. Keep generic syntax parsing tests
in core and feature argument interpretation tests in the owning package. Test layout through actual contribution
updates and subscriptions, including source/metadata changes, cleanup, and geometry shared by drawing and hit testing.
Use plugin integration tests and browser screenshots to verify visible behavior.

## Boundaries To Preserve

Good:

- clearly named semantic files per directive
- `directives/editing/` for shared source rewriting mechanics
- generic directive syntax parsing
- plugin-owned argument interpretation and independent layout requests/widget geometry
- directive-owned tests
- action features remain separate (e.g., group togglers) but delegate source edits to `directives/editing/`

Bad:

- hardcoding optional feature behavior in core
- layout requests or callbacks embedded in directive state, or shared concrete widget buckets
- directive logic split across unrelated domains
- directive-specific comment parsers that duplicate the shared syntax parser
- reintroducing directive-specific `updateGraphicData.ts` files outside `directives/`
- inline regex-based directive line manipulation in effect/action files (use `directives/editing/` instead)
