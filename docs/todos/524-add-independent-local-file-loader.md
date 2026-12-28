---
title: 'TODO: Add an independent local file loader'
priority: Medium
effort: TBD
created: 2026-12-28
issue: null
status: Open
completed: null
---

# TODO: Add an independent local file loader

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

In the local reference, `drums` is an alias for a folder the user chooses. The rest of the path is
relative to that folder. The project saves the reference. The browser stores the folder handle for
the editor's origin in IndexedDB.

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

- Offer **Connect folder** for an unlinked alias. On a user gesture, call `showDirectoryPicker()`
  with read access and save the selected handle under the alias in IndexedDB.
- On reload, retrieve the handle and check `queryPermission({ mode: 'read' })`. Load automatically
  when access is granted. Offer **Reconnect** when permission is needed and call
  `requestPermission({ mode: 'read' })` from the user's click or keypress.
- Let users choose a replacement folder if the handle is missing or stale. Retry references to the
  alias when access returns. For a direct load, provide a way to connect or reconnect without
  editing the directive. Report unavailable browser support and denied access clearly.

### 4. Browse local files

- Start `@loadLocal bin.kick drums/ browse` at the linked root with no file selected. A file
  reference opens its containing folder and loads the file.
- Enumerate the current folder directly through its directory handle. Show `..` first below the
  root, then subfolders and every file the browser exposes. Apply no extension or file type filter.
  Treat `index.uri` as an ordinary file.
- Activate a subfolder to enter it or `..` to go up one level. Hide `..` at the linked root.
  Keep navigation in the picker until the user selects a file.
- In edit mode, selecting a file writes its alias and relative path to the directive as one undoable
  edit, preserves `browse` and loads the bytes. Preserve filenames with spaces and special characters
  across saving and reopening.

## Success Criteria

- [ ] Each loader works alone. A mixed project activates both and supplies the expected bytes to
  `@size` and `@bind`. The old directive and setting are gone.
- [ ] The URL picker still reads a flat manifest. The local picker lists nested folders and files
  of every type, including extensionless files and `index.uri`, without fetching a manifest.
- [ ] Pointer and keyboard navigation leave project source and undo history untouched. Selecting a
  file updates the reference once, and undo restores the previous selection.
- [ ] In Chrome, a reload restores authorized files. Expired permission can be renewed without
  choosing the folder again. A project opened on another computer can link its own copy of the folder.
- [ ] Run Nx build, test, typecheck and lint for both plugins and verify lazy activation and picker
  behavior in the default editor.

## Affected Components

- [URL loader](../../editor/plugins-web/url-loader/README.md) and the new local file loader.
- [Default editor](../../editor/compositions/editor-default/src/lazy-plugins.ts) and
  [gallery editor](../../editor/compositions/editor-gallery/src/lazy-plugins.ts) for lazy activation.
- [Runtime directives](../../editor/core/editor-core/docs/runtime-directives.md#load), examples
  and editor integration tests for the renamed URL syntax and local references.

## Risks & Considerations

An alias identifies a folder on one browser origin. A shared project may need a new folder association.
Keep absolute disk paths, handles and file contents out of serialized source. Reject references that
escape the linked root, including encoded path separators and parent segments.

## Related Items and References

- [Previous inline sample browser proposal](archived/506-add-inline-sample-browser-directive.md)
- [Browser directory picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)
- [Chrome file and folder permissions](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)

## Archive Instructions

On completion, set the status and completion date, move this file to `docs/todos/archived/` and
move its entry to the completed section of [the index](_index.md).
