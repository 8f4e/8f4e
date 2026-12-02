---
title: 'TODO: Add url runtime directive for clickable links'
priority: Medium
effort: 4-8h
created: 2026-03-12
issue: https://github.com/8f4e/8f4e/issues/413
status: Open
completed: null
---

# TODO: Add url runtime directive for clickable links

## Problem Description

The editor currently has no directive for attaching a clickable external link to a code block.

That makes it awkward to associate a module or project with documentation, demos, or a homepage. Users can leave URL comments, but those comments are not interactive and require manual copy/paste.

## Proposed Solution

Add a new runtime directive supported by the editor:

```txt
; @url 8f4e.com
```

The directive should render the URL as a clickable element in the editor and open it in a new browser tab when activated.
The directive input should omit the protocol and the editor should assume `https://`.

Key requirements:

- Treat `@url` as editor metadata only, not as a compiler instruction.
- Accept one URL argument from the directive line, without a protocol prefix.
- Render the URL in a visible way near the code block.
- Open the link in a new tab using safe browser semantics.
- Always construct the destination URL with `https://`.

## Anti-Patterns

- Do not accept or pass through explicit schemes such as `http:`, `https:`, `javascript:`, or `data:`.
- Do not require the compiler to parse or preserve special behavior for this directive.
- Do not make the link open automatically without explicit user interaction.

## Implementation Plan

### Step 1: Interpret the directive in the URL plugin
- Create `@8f4e/editor-plugin-url` under `editor/plugins-web/url/`, since opening browser tabs requires a browser API.
- Match cached `url` records with `matchRuntimeDirectives` from `@8f4e/editor-state` and keep interpreted URLs private to each plugin installation.
- Reject inputs that already include a protocol or otherwise fail the chosen validation rules.

### Step 2: Render clickable URL UI
- Use the shared layout service and generic drawer registration to reserve space, obtain geometry, and draw the plugin's links.
- Render the URL as clickable text or a compact link label associated with the code block.
- Ensure placement does not interfere with text editing or selection.

### Step 3: Add interaction handling
- Subscribe to shared code-block pointer events and consume link activations before default editor interactions.
- Open `https://` + directive value in a new browser tab.
- Use `noopener`/`noreferrer` protection or equivalent browser-safe handling.
- Dispose the plugin's layout contributions, drawer, and pointer listeners on teardown.

### Step 4: Add tests and docs
- Add argument, layout, and interaction tests alongside the URL plugin.
- Install the optional plugin in the default editor composition and test link activation there.
- Document the directive in the runtime directives docs.

## Validation Checkpoints

- `npx nx run @8f4e/editor-plugin-url:test`
- `npx nx run @8f4e/editor-plugin-url:typecheck`
- `npx nx run @8f4e/editor-default:test`
- `rg -n "@url|https://|window.open|noopener|noreferrer" editor docs`

## Success Criteria

- [ ] `; @url 8f4e.com` is recognized as a runtime directive.
- [ ] The URL renders as a clickable element in the editor.
- [ ] Activating the element opens `https://` plus the directive value in a new browser tab.
- [ ] Unsupported or malformed URLs fail safely without breaking rendering.
- [ ] The compiler continues to ignore the directive.
- [ ] The directive is documented in the runtime directives docs.

## Affected Components

- `editor/plugins-web/url/` - new plugin for argument interpretation, private layout and drawing, browser link activation, and tests
- `editor/compositions/editor-default/` - optional plugin installation and integration tests
- `editor/core/editor-state/` - unchanged shared directive, layout, and pointer services
- `editor/core/editor-core/docs/runtime-directives.md` - directive documentation

## Risks & Considerations

- **Security**: URL handling must reject unsafe schemes and avoid opener leaks.
- **Interaction overlap**: Clickable hit areas must not interfere with code editing and block selection.
- **Visual clutter**: Raw URLs can be long, so rendering may need truncation or wrapping rules.
- **Platform behavior**: Opening a new tab should happen from a direct user gesture to avoid popup blocking.
- **Validation scope**: The allowed host/path format should be strict enough to reject malformed values but not so strict that normal HTTPS URLs become annoying to enter.

## Related Items

- **Related**: [TODO 241: Load project from query-param URL](archived/241-load-project-from-query-param-url.md)
- **Related**: [TODO 210: Expose editor editing handles and add an external WebMCP adapter](archived/210-add-editor-editing-handles-and-webmcp-adapter.md)

## Notes

- This TODO records requested behavior only. Implementation is intentionally deferred.
- If raw URL text proves too noisy, a follow-up could add a label form such as `; @url 8f4e.com 8f4e`.
