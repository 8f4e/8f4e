---
title: 'TODO: Add an independent local file loader'
priority: Medium
effort: TBD
created: 2026-12-28
issue: null
status: Completed
completed: 2026-12-28
---

# TODO: Add an independent local file loader

## Resolution

The default editor loads `@loadLocal` and `@loadUrl` independently. Local folder handles are scoped
to the saved session and alias. The local picker lists every file and supports subdirectories and
`..`. The URL picker keeps its flat manifest. The editor uses `loadUrl.baseUrl` for relative URLs.

The browser suite uses real directory handles and IndexedDB with a simulated directory picker.
Permission renewal and denial are covered by unit tests with mocked permission responses.

## Problem Description

The editor's `@load` directive retrieves files by URL. Its inline picker reads a flat list from an
`index.uri` manifest. To use a sample library on disk, project authors need a way to browse the library
and reopen the same files after a page reload without hosting them on a server.

## Proposed Solution

Give each loader its own directive, config provider and inline file browser. A project can use both.

```txt
; @config loadUrl.baseUrl https://example.com/samples/
; @loadUrl bin.snare snares/808.pcm browse
; @loadLocal bin.kick drums/kicks/909.pcm browse
```

In the local reference, `drums` is an alias for a folder the user chooses for this project. The rest
of the path is relative to that folder. The project saves the reference. The browser stores the
folder handle in IndexedDB for the editor's origin.

Both plugins supply read-only byte arrays through the editor's config provider API. Project authors
decide how to interpret the bytes, including the sample format. Existing consumers such as `@size`
and `@bind` can use either source.

## Implementation Plan

### 1. Rename the URL directive

- Keep the `url-loader` package. Rename `@load` to `@loadUrl` and `load.baseUrl` to `loadUrl.baseUrl`.
  Update activation rules, diagnostics, project sources, examples, tests and documentation together.
  Drop the old names without compatibility aliases or migration shims.
- Preserve group-scoped base URLs, caching and the flat `index.uri` picker. Keep folder navigation
  exclusive to the local plugin.

### 2. Add the local plugin

- Create `@8f4e/editor-plugin-local-file-loader` under `editor/plugins-web/local-file-loader`.
  Register a separate project-scoped lazy entry for `@loadLocal` in the default editor.
- Copy the inline picker into the local package. Each plugin owns its UI, state and lifecycle.
  Either package must be removable without changing the other. Use the existing editor services
  directly and keep the two plugins free of imports from each other or a shared loader library.
- Resolve each reference within its linked root and read the selected file as raw bytes. Support
  direct loads without `browse`. Report missing files at the directive and discard stale reads
  after source changes, folder replacement or disposal.

### 3. Connect and restore folders

- Scope each folder association to the project and alias. Give each newly opened project a fresh
  local identifier and restore it alongside the autosaved session. Keep it outside project source.
  Edits and undo preserve the association. Opening another project requires an explicit connection
  even if it uses the same alias and the browser still grants access to the previous folder.
- Treat a project opened through `?projectUrl=` as a new project. The editor autosaves it, so a
  reload can restore it as the current session. Until the user connects a folder for that project,
  both the initial open and subsequent reloads must wait for approval before reading local files.
- Offer **Connect drums** for an unlinked alias. On a user gesture, call `showDirectoryPicker()`
  with read access and save the handle under the project identifier and alias in IndexedDB.
  On session restore, check `queryPermission({ mode: 'read' })` on the saved handle. Load automatically
  when access is granted. Offer **Reconnect drums** when permission is needed and call
  `requestPermission({ mode: 'read' })` from the user's click or keypress.
- Show the action in the picker with `browse`. For a direct load, show a single inline action below
  the directive while access is needed and remove it once connected. Allow both actions in view
  and edit modes. Changing the selected file requires edit mode.
- Let users choose a replacement folder if the handle is missing or stale. Retry all references to
  the alias in the current project when access returns. Report unavailable browser support and
  denied access clearly.

### 4. Browse local files

- Start `@loadLocal bin.kick drums/ browse` at the linked root with no file selected. A file
  reference opens its containing folder and loads the file.
- Enumerate the current folder directly through its directory handle. Show `..` first below the
  root, then subfolders and every file the browser exposes. Apply no extension or file type filter.
  Treat `index.uri` as an ordinary file.
- Activate a subfolder to enter it or `..` to go up one level. Hide `..` at the linked root.
  Keep navigation in the picker until the user selects a file.
- In edit mode, selecting a file writes its alias and relative path to the directive as one undoable
  edit, preserves `browse` and loads the bytes.
- Directive arguments are separated by whitespace. Percent-encode each folder and file name
  separately, keeping `/` as the separator. Show the original names in the picker. For example,
  selecting `Kick 01.pcm` writes `drums/kicks/Kick%2001.pcm`. Decode each segment once when
  resolving the reference so literal percent signs survive saving and reopening.

## Success Criteria

- [x] Each loader works alone. A mixed project activates both and supplies the expected bytes to
  `@size` and `@bind`. The old directive and setting are gone.
- [x] The URL picker still reads a flat manifest. The local picker lists nested folders and files
  of every type, including extensionless files and `index.uri`, without fetching a manifest.
- [x] Pointer and keyboard navigation leave project source and undo history untouched. Selecting a
  file updates the reference once, and undo restores the previous selection.
- [x] In Chromium, reloading an approved session restores its files. Expired permission can be renewed
  without choosing the folder again. Another project using the same alias requires its own connection.
- [x] Open a project through `?projectUrl=` with an alias already linked in the previous project.
  Verify that no local reads occur before approval, including after an autosave and reload.
- [x] In view mode, connect and reconnect a direct load without changing source. In edit mode, select
  a file with spaces and a literal `%` in its path and verify that reopening loads the same bytes.
- [x] Run Nx build, test, typecheck and lint for both plugins and verify lazy activation and picker
  behavior in the default editor.

## Affected Components

- [URL loader](../../../editor/plugins-web/url-loader/README.md) and [local file loader](../../../editor/plugins-web/local-file-loader/README.md).
- [Default editor](../../../editor/compositions/editor-default/src/lazy-plugins.ts) and
  [gallery editor](../../../editor/compositions/editor-gallery/src/lazy-plugins.ts) for lazy activation.
- [Session persistence](../../../editor/plugins-web/session-persistence/README.md) for restoring the
  local project identifier alongside the autosaved project.
- [Runtime directives](../../../editor/core/editor-core/docs/runtime-directives.md#loadlocal), examples
  and editor integration tests for the renamed URL syntax and local references.

## Risks & Considerations

An alias identifies a folder within the current project. A shared project needs a new folder association.
Keep absolute disk paths, handles and file contents out of serialized source. Reject references that
escape the linked root, including encoded path separators and parent segments.

## Related Items and References

- [Previous inline sample browser proposal](506-add-inline-sample-browser-directive.md)
- [Web app project URL handling](../../../apps/editor-webapp/src/main.ts)
- [Directive argument parsing](../../../editor/core/editor-state/src/directives/parseDirectiveLineRecord.ts)
- [Browser directory picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)
- [Chrome file and folder permissions](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)
