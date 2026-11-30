# Editor wire geometry

`@8f4e/editor-wire-geometry` supplies the straight, S-curve, and loose wire renderers with a shared connection
tracker. Each installation owns its tracker and disposes it with the renderer. The package does not draw wires,
allocate GPU resources, or depend on connector presentation.

The tracker uses accepted compiler metadata and settled editor layout to find declaration, fixed reference, and
group `expose` endpoints in the active project level. It indexes outputs by byte address and refreshes independently
on compiler or layout changes. Each draw reads current pointer slots from memory and uses the frame's rendered block
origins for both endpoints, including offscreen blocks.

Run `npx nx test @8f4e/editor-wire-geometry` for geometry coverage. Rasterization and screenshot tests stay with
the individual renderers.
