# Entry outlines

`entryOutlinesPlugin` draws borders and labels for `state.project.entryBounds` below code blocks through
`registerCanvasBackgroundDrawer`. It translates world coordinates into the rendered viewport and owns border
thickness, label offsets, and palette selection. Bounds updates prepare the geometry and label glyphs used for drawing.
Selecting a code block highlights its entry border with `strokeStrong` and a two-pixel stroke, matching highlighted
wires. Other entry borders use `strokeBase` and a one-pixel stroke. Selection is read from the active project level
on every frame, including nested groups.

Editor-state owns entry membership, padded bounds, updates, and insertion hit testing. Creating a module inside
an entry assigns it to that entry; outside all bounds core allocates a fresh entry. Those semantics work without
this drawing plugin.

The plugin can load through a deferred registry after `ready`.
Disposal unregisters its drawer and bounds subscription. It creates no input handlers and uses no browser APIs.

Run Nx `build`, `test`, `typecheck`, and `test:screenshot` for this package. Unit tests cover drawing from prepared
core bounds, selection highlighting, current geometry/grid values, and drawer disposal. Browser screenshots use
core and local block fixtures for root/nested project views. Bounds and insertion tests live in editor-state;
no sibling plugins are installed.
