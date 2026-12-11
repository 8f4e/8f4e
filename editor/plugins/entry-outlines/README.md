# Entry outlines

`entryOutlinesPlugin` draws borders and labels for `state.project.entryBounds` below code blocks through
`registerCanvasBackgroundDrawer`. It translates world coordinates into the rendered viewport and draws one-pixel
borders. Bounds updates prepare the geometry and label glyphs used for drawing. Selecting a code block changes its
entry border color from `strokeBase` to `strokeStrong`, matching highlighted wires. Selection is read from the active
project level on every frame, including nested groups.

When a module in the active level has a compiler-resolved `fn&` binding to a local entry, the entry's outline draws a
`[>]` connector before its label.

Editor-state owns entry membership, padded bounds, updates, and insertion hit testing. Creating a module inside
an entry assigns it to that entry; outside all bounds core allocates a fresh entry. Those semantics work without
this drawing plugin.

The plugin can load through a deferred registry after `ready`.
Disposal unregisters its drawer and bounds subscription. It creates no input handlers and uses no browser APIs.

Run Nx `build`, `test`, `typecheck`, and `test:screenshot` for this package. Unit tests cover drawing from prepared
core bounds, selection highlighting, current geometry/grid values, and drawer disposal. Browser screenshots use
core and local block fixtures for root/nested project views. Bounds and insertion tests live in editor-state;
no sibling plugins are installed.
