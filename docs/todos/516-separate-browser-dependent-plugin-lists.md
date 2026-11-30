---
title: 'TODO: Decide whether to separate host plugin lists'
priority: Low
effort: TBD
created: 2026-10-27
issue: null
status: Open
completed: null
---

# TODO: Decide whether to separate host plugin lists

## Current Behavior

[PR #1572](https://github.com/8f4e/8f4e/pull/1572) already separated plugins into [`editor/plugins/` and
`editor/plugins-web/`](../../editor/AGENTS.md#ownership). The classification includes injected browser objects and
browser API types. This TODO does not ask to repeat that package split.

The default composition still exposes one `plugins` override. Omission installs the default feature plugins; an
explicit list replaces them, and an empty list omits them. The compiler plugin is installed first in every case.

## Decision

Identify a concrete host that needs to override browser-dependent and browser-independent features separately.
Decide whether two options improve that use case enough to justify new override and ordering rules, or whether the
package distinction and existing caller-owned list are sufficient.

If adopted, the two options would look like this at the browser composition boundary:

```ts
mountDefaultEditor(canvas, {
	plugins: [favoritesPlugin, removeMemoryConnectionsPlugin],
	browserPlugins: [binaryAssetsPlugin, screenshotPlugin],
});
```

The browser plugins are instances constructed with the resources needed for that editor. The composition would
combine both lists for the existing installer, with no second plugin contract or lifecycle.

## Implementation Scope If Adopted

- Define how defaults, omitted lists, explicit overrides, and empty lists interact. Document what changes for existing
  callers using the single `plugins` override.
- Preserve compiler-first and other order-sensitive registrations, including menu, directive, and drawing behavior.
- Keep independent plugin instances, plugin-owned cleanup, and the shared setup context. Update host examples and
  test the documented composition and disposal behavior.

## Success Criteria

- [ ] A decision records a host use case for separate lists or why the current single list is sufficient.
- [ ] If adopted, tests cover defaults and overrides, installation order, and each editor's independent cleanup.

## Affected Components

- `editor/compositions/editor-default/src/index.ts` - Default plugin composition and host options.
- `editor/core/editor-core/src/plugins.ts` - Shared installation contract and lifecycle.
- Editor host examples and plugin documentation - Show the separate lists.

## Risks & Considerations

Splitting a previously interleaved list must account for order-sensitive registrations, particularly overlays.
Keep classification visible without introducing a second installation lifecycle. Type or dependency enforcement
can be considered separately from the initial composition change.

## Related Items

- [TODO 508: Design lazy loading for editor plugins](archived/508-design-editor-plugin-lazy-loading.md)

## References

- [Editor plugin contract](../../editor/core/editor-core/README.md#plugins)
- [Default editor composition](../../editor/compositions/editor-default/README.md)

## Archive Instructions

When completed, set `status: Completed` and the completion date, move this file to `archived/`, and update
`_index.md` to move its entry to Completed TODOs.
