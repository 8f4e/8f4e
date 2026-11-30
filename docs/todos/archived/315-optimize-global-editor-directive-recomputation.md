---
title: 'TODO: Optimize global editor directive recomputation'
priority: Medium
effort: 3-6h
created: 2026-03-16
issue: https://github.com/8f4e/8f4e/issues/556
status: Superseded
completed: 2026-11-29
---

# TODO: Optimize global editor directive recomputation

## Resolution

Per-block directive parsing is cached and project transactions settle directives before publishing changes. The
remaining work is incremental global resolution, tracked in [issue #1569](https://github.com/8f4e/8f4e/issues/1569)
.

## Problem Description

Project transactions resolve project-wide directives after source changes or configuration schema changes.
[resolveProjectDirectives.ts](../../../editor/core/editor-state/src/directives/global/resolveProjectDirectives.ts) walks the authored project tree in spatial order, and [resolveGlobalEditorDirectives.ts](../../../editor/core/editor-state/src/directives/global/resolveGlobalEditorDirectives.ts) scans cached directive records to collect configuration entries, an initial mode, and errors.

Why this is a problem:
- source transactions are frequent while editing
- most edits only affect one block
- full-project recomputation is unnecessary work if we can maintain per-block directive contributions incrementally

Important constraint:
- this is not as simple as "only inspect the changed block"
- `@config` uses spatial precedence across the whole project, while `@mode` must appear at most once
- editing, moving, or deleting one block can change which remaining declaration is authoritative

## Proposed Solution

Introduce incremental recomputation for global editor directives.

High-level approach:
- cache each block's global editor directive contributions separately
- on source edits, recompute only the changed blocks' contributions
- merge cached per-block contributions into the project-global result without reparsing unrelated blocks

Possible implementation shape:
- store a lightweight per-block global-directive summary keyed by block id or creation index
- collect per-block `@config` entries and `@mode` declarations
- derive configuration, the initial mode, and error list from cached block summaries

## Anti-Patterns

- Do not assume a selected-block edit can be resolved from that block alone.
- Preserve both directives' ordering and validation rules.
- Do not duplicate parsing logic outside the global editor directive feature area.

## Implementation Plan

### Step 1: Define per-block contribution shape
- Add an internal representation for one block's global editor directive contribution
- Ensure it can represent declarations, duplicate-compatible values, and conflict candidates

### Step 2: Cache block-level contributions
- Recompute summaries for source-edited or inserted blocks through the project transaction service
- Remove summaries when blocks are deleted and rebuild ordering when positions or collections change

### Step 3: Merge cached contributions into project configuration
- Resolve configuration entries and the initial mode from cached block summaries
- Replace `state.codeErrors['editor-directives']` with errors from the merged result

### Step 4: Add focused tests
- Cover unchanged-project edits
- Cover edits that introduce or remove conflicts
- Cover edits that delete the previously authoritative declaration

## Validation Checkpoints

- `sed -n '1,200p' editor/core/editor-state/src/directives/global/resolveProjectDirectives.ts`
- `sed -n '1,240p' editor/core/editor-state/src/directives/global/resolveGlobalEditorDirectives.ts`
- `npx nx run @8f4e/editor-state:test`

## Success Criteria

- [ ] Source edits no longer require scanning every block's cached directive records.
- [ ] Structural project changes still produce correct global editor directive results.
- [ ] Conflict detection remains correct when declarations are added, changed, or removed.
- [ ] Configuration schema changes and initial mode still resolve correctly.

## Affected Components

- `editor/core/editor-state/src/project/transactions.ts` - coordinates source and configuration settlement
- `editor/core/editor-state/src/directives/global/resolveGlobalEditorDirectives.ts` - currently resolves from a full code block scan
- `editor/core/editor-state/src/directives/global/` - likely home for block-level contribution caching helpers

## Risks & Considerations

- **Incorrect incremental merge**: conflict handling can become wrong if block-level contributions are underspecified.
- **Cache invalidation**: block identity and deletion/reordering behavior must be handled carefully.

## Notes

- The current implementation is correct but not incremental.
- Keep configuration schema contributions owned by their features; the core owns project directive resolution.
