# Local File Loader

`@8f4e/editor-plugin-local-file-loader` reads files from a folder the user connects. It supplies
read-only byte arrays through the editor's config provider API. The project interprets the bytes.

```txt
; @loadLocal bin.kick drums/kicks/Kick%2001.pcm
; @loadLocal bin.snare drums/ browse
```

The first segment is a case-sensitive alias made of letters, digits, underscores or hyphens.
Each remaining segment names a folder or file under the linked root. Encode spaces as `%20`
and literal percent signs as `%25`. Empty segments, `.`, `..` and encoded separators are invalid.
The destination needs an installed binary schema such as `bin.*`.

Choose **Connect drums** to grant read access in a browser with the File System Access API and
IndexedDB. With `browse`, the picker opens at the given directory or the selected file's parent.
It lists subfolders and all files, including `index.uri`, directly from the directory. Use `..` to
move up within the linked folder. Navigation leaves source untouched. Selecting a file in edit
mode writes its relative path in one undoable edit and keeps `browse`. Direct loads show a single
connection action while access is needed. Both modes allow connecting and reconnecting.

The default editor lazy-loads the plugin for `@loadLocal` anywhere in the project. A custom host
supplies a stable identifier for the current project through `getProjectId`. It must be available
at setup and updated before the loader handles `projectWillReplace`. For example, install the
session plugin first and pass its getter to the local loader.

```ts
import { createLocalFileLoaderPlugin } from '@8f4e/editor-plugin-local-file-loader';
import { createSessionPersistencePlugin } from '@8f4e/editor-plugin-session-persistence';

const session = createSessionPersistencePlugin({ storage: localStorage, storageKey: 'project_editor', restoreOnStartup: true });
const plugins = [session, createLocalFileLoaderPlugin({ getProjectId: session.getProjectId })];
```

The plugin stores handles in IndexedDB by project identifier and alias. Session restoration checks
read permission and loads authorized files automatically. **Reconnect** requests permission on the
saved handle. A newly opened project needs its own connection even when it uses the same alias.
Project source contains only references.

References to the same file share a read and a loading indicator. The provider reports file errors
at the directive. Replacing a project, removing the last reference or disposing the plugin cancels
pending work and releases the corresponding bytes. Browser operations that finish later are ignored.

Run the package's Nx `build`, `test`, `typecheck` and `lint` targets. The default editor's
`test:screenshot` target covers the picker, session restoration and mixed local and remote loads.
