# Project Loading

Core owns generic project replacement. Hosts and plugins dispatch `loadProject` with `{ project }`,
where project is the compiler-owned `ProjectObjectModel`. The project transaction service normalizes the generated
root `constants env`, installs the prepared tree and settles source and layout before publishing the completed replacement.
Loading copies incoming code and entry arrays once into editor-owned source. Editor transactions replace these arrays
so retained history snapshots and serialized models can share their original source.
It emits `projectWillReplace` once before publishing the replacement tree, configuration or other derived state,
including when reopening identical source. The outgoing project is still current during the event. Plugins that
must release outgoing project resources or invalidate project-owned state subscribe to this lifecycle event rather
than intercepting the `loadProject` request. The event runs within the replacement transaction, so synchronous
contribution changes settle with the replacement; listeners must not start another project transaction.
The `projectChange` record with kind `replace` remains the settled notification. Consumers needing current compiler
artifacts wait for the next accepted compiler result.
Modules and groups occupy the same ordered
`execution` sequence; group ids are retained as editor creation indices. Loading an unpositioned group preserves its
source instead of adding a position directive that changes execution order. The optional project-new plugin owns the
New Project menu item, which directly dispatches `loadProject` with an empty project so plugins can observe the
same replacement path.

Undo and redo restore immutable authored snapshots within the current project, reusing their code and entry arrays.
They do not dispatch the action for
loading an unrelated project or emit `projectWillReplace`. The shared restoration flow requests viewport placement
once after the completed project change and synchronous layout contributions. File associations, disk imports,
URL fetching, and session persistence belong to plugins.

`@8f4e/editor-core` loads its `initialProject` option (or an empty project) after the first resize, then awaits
`prepareInitialProject` handlers so that project loading and configuration settle before the selected atlas is loaded.
Generic serialization remains under `project/serialization` and is exported by editor-state.
