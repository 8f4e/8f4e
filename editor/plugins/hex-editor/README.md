# Hex Editor Plugin

`@8f4e/editor-plugin-hex-editor` displays live memory and binary config values.

```text
; @config bin.kick SGVsbG8h
; @hex bin.kick
; @hex &buffer 16 12
; @hex &player:buffer
```

Use `&buffer` in the module that declares it or on the group block that exposes it. Notes use qualified addresses
such as `&player:buffer` and `&audio:gain`. The compiler supplies the declared byte length, excluding alignment
padding. The viewer shows live bytes in memory order with offsets relative to the start of the declaration.

The editor accepts binary values from any binary-typed config path and resolves group-scoped paths in the owning group. The config
source may be in a different block. Multiple editors of one value share the data but retain independent selection
and scrolling. Use `@hex target [width [height]]` to set the number of bytes per row and visible rows. Width accepts 1 to 64 columns
and defaults to 4. Height accepts 4 to 64 rows and defaults to 8. With nonempty data, the widget places hexadecimal
offsets, hex bytes, and an ASCII preview at the left. Non-printable bytes appear as dots. The scrollbar sits at the
right edge of the code block and is highlighted while the widget is focused. In either mode, click a cell or navigate
into the gap to focus it. The selected hex byte is enclosed in square brackets while the widget is focused.
Arrow keys move the selection. Page Up and Page Down move by a page. Click a scrollbar
arrow to move one row, or click the track or drag the thumb to scroll farther. Escape leaves the widget.

In edit mode, type two hexadecimal digits to overwrite the selected byte of a writable value and advance. Moving the
selection or leaving the widget cancels an incomplete byte. A memory edit changes the running program's memory.
The program can overwrite the byte during execution. Declaration defaults stay as authored.

The config provider owns persistence for config edits and can supply read-only values. A writable provider receives a
new array containing the edited bytes. The `@config` provider encodes short values as inline base64 and updates long
argument references in place. Source history tracks inline edits. Missing targets and nonbinary config values are
reported on the directive.

The default and gallery editors lazy-load the plugin when `@hex` is present in the current view. Other hosts can use
`createHexEditorPlugin()` for config editing and live memory viewing. Pass the compiler's writer to
`createHexEditorPlugin({ writeMemory })` to enable live memory editing. The separate bin-config plugin registers the
optional `bin.*` namespace.
