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

The provider marks the destination pending until a file is selected, the folder is accessible and
the bytes are available. An empty file supplies a resolved zero-length array. Waiting for folder
access leaves the connection action visible. A file read failure keeps the destination pending
and reports the error at the directive.

The default editor lazy-loads the plugin for `@loadLocal` anywhere in the project. Custom hosts
can install it directly. It reads the project identity from core and works independently of the
session persistence plugin.

```ts
import { localFileLoaderPlugin } from '@8f4e/editor-plugin-local-file-loader';

const plugins = [localFileLoaderPlugin];
```

The plugin stores handles in IndexedDB by `state.project.id` and alias. Session restoration checks
read permission and loads authorized files automatically. **Reconnect** requests permission on the
saved handle. A newly opened project needs its own connection even when it uses the same alias.
Project source contains only references.
If a file read fails, the loader refreshes the affected folder listings so the picker can offer
**Connect** for a missing folder or **Reconnect** for expired permission.

References to the same file share a read and a loading indicator. Replacing a project, removing the
last reference or disposing the plugin cancels pending work and releases the corresponding bytes.
Browser operations that finish later are ignored.

Run the package's Nx `build`, `test`, `typecheck` and `lint` targets. The default editor's
`test:screenshot` target covers the picker, session restoration and mixed local and remote loads.
