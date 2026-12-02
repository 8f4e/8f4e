---
title: 'TODO: Add jump runtime directive for code block navigation'
priority: Medium
effort: 4-8h
created: 2026-03-14
issue: https://github.com/8f4e/8f4e/issues/400
status: Open
completed: null
---

# TODO: Add jump runtime directive for code block navigation

## Problem Description

The editor currently supports code block navigation through the context-menu jump flow, but there is no in-code directive for linking one code block to another.

That makes it awkward to build navigable projects where one block acts as an entry point, hub, or table of contents for other blocks. Users can leave comments that mention another code block id, but those comments are not interactive and do not move the viewport.

## Proposed Solution

Add a new runtime directive supported by the editor:

```txt
; @jump foo
```

The directive should take exactly one argument: the target code block's source name. Clicking the directive row should select the matching code block in the current project level and center the viewport on it, using the existing jump navigation behavior.

Key requirements:

- Treat `@jump` as editor metadata only, not as a compiler instruction.
- Resolve the directive argument directly against the code block's source `name` in the current level.
- Do not depend on `@favorite` or any other directive.
- If no unique matching code block exists, treat activation as a no-op.
- Keep the behavior local to the editor interaction/rendering pipeline.

## Anti-Patterns

- Do not route `@jump` lookup through `@favorite`.
- Do not introduce a second code-block navigation implementation if the existing jump path can be reused.
- Do not make plain comment text clickable unless it is a valid `@jump` directive.
- Do not auto-jump on load or hover; the jump should happen only on explicit click.

## Implementation Plan

### Step 1: Interpret the directive in the jump plugin
- Create `@8f4e/editor-plugin-jump` under `editor/plugins/jump/`.
- Match cached `jump` records with `matchRuntimeDirectives` from `@8f4e/editor-state`; require exactly one source name argument.
- Keep clickable-row data private to the plugin and use the shared layout and drawer services for geometry and rendering.

### Step 2: Reuse existing code block navigation
- Subscribe to shared code-block pointer events and consume jump activations before default editor interactions.
- Match the target's source name in the active level, then call the existing `jumpToCodeBlock` helper with its `creationIndex` to select and center the block. The favorite-specific event is not needed.
- Do nothing when the target is missing or ambiguous; dispose the plugin's layout contributions, drawer, and listeners on teardown.

### Step 3: Add interaction tests and docs
- Add argument, hit-testing, and click-to-jump tests alongside the jump plugin.
- Install the optional plugin in the default editor composition and test activation through shared navigation.
- Verify that the selected block and viewport update correctly after clicking a valid jump directive.
- Document `@jump` in the runtime directives docs with at least one example.

## Validation Checkpoints

- `npx nx run @8f4e/editor-plugin-jump:test`
- `npx nx run @8f4e/editor-plugin-jump:typecheck`
- `npx nx run @8f4e/editor-default:test`

## Success Criteria

- [ ] `; @jump foo` is recognized as a runtime directive.
- [ ] Clicking a valid `@jump` directive selects the uniquely named target code block `foo` in the current level.
- [ ] The viewport centers on the target block after the jump.
- [ ] Missing or ambiguous targets fail safely without throwing or breaking interaction.
- [ ] The compiler continues to ignore the directive.
- [ ] The directive is documented in the runtime directives docs.

## Affected Components

- `editor/plugins/jump/` - new plugin for argument interpretation, private layout and drawing, interaction, and tests
- `editor/compositions/editor-default/` - optional plugin installation and integration tests
- `editor/core/editor-state/` - unchanged shared directive, layout, pointer, and `jumpToCodeBlock` navigation services
- `editor/core/editor-core/docs/runtime-directives.md` - directive documentation

## Risks & Considerations

- **Hit-testing overlap**: click handling for `@jump` should not interfere with dragging, cursor placement, or other directive widgets.
- **Duplicate names**: test that ambiguous names in the current level do not trigger a jump.
- **Collapsed blocks**: jump activation should still target the correct block regardless of hide/collapse display transformations.

## Related Items

- **Related**: [TODO 299: Move favorite directive under central directive system](archived/299-move-favorite-directive-under-central-directive-system.md)
- **Related**: [TODO 300: Extract directive editing into shared feature](archived/300-extract-directive-editing-into-shared-feature.md)
- **Related**: `docs/todos/297-add-url-editor-directive.md`

## Notes

- This TODO reflects the narrowed design: `@jump` resolves a source name in the active level and does not depend on `@favorite`.
