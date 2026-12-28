---
title: 'TODO: Add an inline sample browser directive'
priority: Medium
effort: TBD
created: 2026-10-22
issue: null
status: Superseded
completed: 2026-12-12
---

# TODO: Add an inline sample browser directive

## Resolution

The inline `@load … browse` picker supersedes the proposed `@browser` directive. The picker reads a flat
`index.uri` list of absolute file URLs. After a selection, it displays the list from the selected file's
directory. Choosing a file updates the existing `@load` URL in project source as an undoable edit and loads
the selected asset. The saved URL persists when the project is reopened. See the
[runtime directive reference](../../../editor/core/editor-core/docs/runtime-directives.md#loadurl),
[PR #1721](https://github.com/8f4e/8f4e/pull/1721), and [PR #1753](https://github.com/8f4e/8f4e/pull/1753).

## Problem Description

Referencing sample files requires typing or copying long URLs into `@load bin.<id>`. Exploring a collection
and switching between samples would be easier with a file selector inside the editor.

## Proposed Idea

Add a runtime directive that renders a directory browser within a code block, for example:

```txt
; @browser https://baseurl.com/folder/samples/ bin.amen
```

The browser lists folders and files under the supplied URL. Selecting a folder navigates into it; selecting a file
creates or updates `; @load bin.amen <selected-file-url>` in the project source. The existing binary asset
loading flow then loads the selected sample.

Keep the selected file visible in the list and make selection a normal, undoable source edit that survives saving
and reopening the project. A compact, scrollable list could keep the widget's size manageable.

## Open Questions

- Should the directive target a specific `@load` declaration or update the effective loader for a config path?
- How should the host expose its file list? A generated JSON index could work with static hosting; directory-listing
  endpoints are another possibility. A folder URL alone does not guarantee that its contents can be enumerated.
- What listing format and cross-origin access configuration should be supported initially?
- Where should the generated config line live, and how should existing or duplicate declarations be handled?
- Should search, filtering, or audio preview be included initially or added later?

## Success Criteria

- [ ] A directive displays a navigable folder/file list inside its code block.
- [ ] Selecting a file updates the bound asset URL in saved project source.
- [ ] Selection participates in undo/redo and triggers the existing asset-loading flow.

## Notes

This is an initial idea; directive syntax, listing protocol, and interaction details remain open.
