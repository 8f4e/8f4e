# Hex Editor Plugin

`@8f4e/editor-plugin-hex-editor` displays and, when writable, edits binary config values:

```text
; @config bin.kick SGVsbG8h
; @hex bin.kick
; @hex bin.kick 16 12
```

The editor accepts binary values from any binary-typed config path and resolves group-scoped paths in the owning group. The config
source may be in a different block. Multiple editors of one value share the data but retain independent selection
and scrolling. Use `@hex path [width [height]]` to set the number of bytes per row and visible rows. Width accepts 1 to 64 columns
and defaults to 4. Height accepts 4 to 64 rows and defaults to 8. With nonempty data, the widget shows
hexadecimal offsets, printable ASCII (non-printable bytes appear as dots), and a right-aligned scrollbar highlighted while focused. In either mode, click a cell or navigate into the gap to focus it. Arrow keys move the selection;
Page Up and Page Down move by a page. Click or drag the scrollbar to reach additional rows. Escape leaves the widget.

In edit mode, type two hexadecimal digits to replace the selected byte of a writable value and advance to the next byte. Moving the
selection or leaving the widget cancels an incomplete byte. Missing config paths and nonbinary values are reported
on the directive. The plugin does not insert or remove bytes. Writes go through the generic config provider API;
the provider owns persistence. Native values are replaced with a new array when edited rather than modified in place.
With `@config`, the provider encodes bytes into base64; short values stay inline and follow ordinary source history, while
long argument references are updated in place. A read-only provider can supply values for viewing without enabling
byte edits. The plugin never accesses runtime memory and does not implement
its own undo/redo history.

The default and gallery editors lazy-load the plugin when `@hex` is present in the current view. Other hosts can install
`hexEditorPlugin` with their plugin list; there are no host resource dependencies. The separate bin-config plugin
registers `bin.*` but is not required by the hex editor.
