# Session Persistence Plugin

`@8f4e/editor-plugin-session-persistence` retains the editor's project between instances. The host supplies storage
and the key; the plugin owns JSON reads/writes, restoration, autosave subscriptions, and disposal.

```ts
createSessionPersistencePlugin({
    storage: localStorage,
    storageKey: 'project_editor',
    restoreOnStartup: true,
})
```

Storage needs only `getItem` and `setItem`. The plugin saves the compiler-owned `ProjectObjectModel` as JSON with
an additional `sessionProjectId` field. It uses the public `serializeToProject` helper to save the entire root
project, including nested groups, even when the editor is displaying a child slice.

The plugin exposes `getProjectId()` for local associations such as connected folders. The identifier survives
edits, undo, redo and session restoration. Replacing the project generates a new identifier before other plugins
handle the replacement. The session plugin removes the field before loading project data into core.

On the source-only `prepareInitialProject` event, the plugin reads and restores the saved project through `loadProject`,
then installs its autosave subscriptions and saves the resulting project once. Setup performs no storage I/O. Missing storage
leaves core's initial project in place. If reading or restoring a stored project fails, the plugin reports the failure in
the editor console and skips the initial save to avoid overwriting the rejected session. Old sessions with an empty
root `code` field restore normally; nonempty standalone root source is rejected. The host disables restoration when
another source has initial-project priority.

Autosaving starts during `prepareInitialProject` regardless of `restoreOnStartup`. It subscribes to completed `projectChange`
notifications and saves once after each edit, API batch, undo/redo, or project replacement, with derived state ready.
Selection, caret movement, and navigation do not trigger saves.

A pending project URL may leave an empty project saved until fetching succeeds. A failed fetch or closed editor can
leave that empty session persisted. The plugin performs no coordination with pending URL fetches. Disposal releases
all listeners and subscriptions.

Run the package's `build`, `test`, and `typecheck` Nx targets to verify it.
