# Keyboard editing plugin

`@8f4e/editor-plugin-keyboard-editing` exports `createKeyboardEditingPlugin({ inputTarget })`.
The browser host supplies its canvas; the shared plugin context remains browser independent.

Own edit-mode caret movement and drawing, typing, Tab, newline, backspace, and edit-only undo/redo shortcuts. The entry point buffers keyboard input while its mode-triggered implementation import is pending.

Each installation owns its listener and cleanup. This plugin does not install or depend on another keyboard plugin.

Verify with `npx nx run @8f4e/editor-plugin-keyboard-editing:build|test|typecheck`.

The input bridge listens during capture. While the editing module loads, it queues keydown, keyup, and blur events and stops their
propagation. It replays fresh events through the input target after loading, so navigation and mode switching keep
working in the original order without dependencies on their implementations. External mode exit, project replacement,
and disposal discard pending presses while still delivering queued releases and blur events. Once loaded, the implementation stays available until disposal and checks edit
mode before processing keys. Core history remains available to programmatic editing independently of keyboard input.

The input bridge visits gaps with a `focusTarget` during vertical navigation in either mode, without loading source
editing in view mode. It routes keydown events exclusively to the focused widget through `focusedGapKeyDown`.
Its owner explicitly calls `leaveFocus` to exit; unhandled keys and
paste do not edit the source. While a gap owns focus there is no source caret, and the widget is responsible for
its own caret. Core retains the previous visual column for restoring the source caret on release.
In edit mode, the loaded implementation handles source arrow keys, preserving visual columns across tabs on vertical
movement. Mutations calculate their resulting caret position directly. Shared source positions and tab geometry
remain core services. `setSourceCaret` publishes the row, column, and settled vertical position together. Tab stops come from the
selected block's source-prepared `tabStopsByLine`; moving the caret does not reparse tab directives. Each installation
prepares the caret's horizontal position from the source column, tab stops,
line-number gutter, and grid width when its editing implementation loads, when the selection or cursor changes,
and after `codeBlockLayoutsChanged` identifies the current project group and selected block.
The drawer reads that private coordinate and core's shared vertical source position for folds and contributed gaps;
it performs no source parsing or coordinate calculation. Core stores no caret-only horizontal coordinate.
The caret draws through `registerCodeBlockDrawer`, with layering determined by registration order. Install code rendering before the input plugins to preserve that layering. The input bridge owns this registration
and removes it together with the presentation layout listener on disposal; it draws only
once the implementation has loaded and only for the selected block in edit mode when no gap is focused.

The loaded implementation handles native `paste` events using `clipboardData` plain text. `insertText` splices single- or multiline text at the caret, preserving the current line prefix/suffix and placing the caret at the inserted text's end. Paste submits one source-edit batch, using the same history and compiler notifications as typing. Paste events are not buffered during loading.

## Loading indicators

The first implementation import contributes ID `text-editing` and message `Loading text editing...`. Loading and
setup report done/failed; disposal cancels pending work. Results remain in state independently of presentation. The implementation
is reused across later mode changes.
