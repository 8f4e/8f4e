# Hex Editor Plugin

`@8f4e/editor-plugin-hex-editor` displays and edits the decoded bytes of an authored base64 config string:

```text
; @config bin.kick SGVsbG8h
; @hex bin.kick
```

The editor accepts any string-valued config path and resolves group-scoped paths in the owning group. The config
source may be in a different block. Multiple editors of one value share the data but retain independent selection
and scrolling. Each valid directive with nonempty data contributes an
eight-row gap with four bytes per row, hexadecimal offsets, printable ASCII (non-printable bytes appear as dots),
and a right-aligned scrollbar highlighted while focused. In either mode, click a cell or navigate into the gap to focus it. Arrow keys move the selection;
Page Up and Page Down move by a page. Click or drag the scrollbar to reach additional rows. Escape leaves the widget.

In edit mode, type two hexadecimal digits to replace the selected byte and advance to the next byte. Moving the
selection or leaving the widget cancels an incomplete byte. Missing config paths and invalid base64 values are reported
on the directive. The plugin does not insert or remove bytes. Long argument values are updated
in place; an inline value receives a reference containing the edited data in one source transaction. Subsequent byte
changes persist without their own history entries. The plugin never accesses runtime memory and does not implement
its own undo/redo history.

The default and gallery editors lazy-load the plugin when `@hex` is present in the current view. Other hosts can install
`hexEditorPlugin` with their plugin list; there are no host resource dependencies. The separate bin-config plugin
registers `bin.*` but is not required by the hex editor.
