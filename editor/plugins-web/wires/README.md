# Wires plugin

`@8f4e/editor-plugin-wires` owns wire endpoint layout and the straight WebGL wire pass. Install `wiresPlugin` to draw
connections independently of connector sprite presentation.

The wire tracker uses compiler metadata and settled editor layout to find declaration, fixed reference, and group
`expose` endpoints, including endpoints outside the viewport. It indexes outputs by byte address for the current
project level. It refreshes the index on accepted compiler metadata changes and settled layout notifications
independently. Each frame reads live pointer slots from memory and uses the compiler-resolved address for fixed
references. Endpoint offsets stay relative to their blocks; the frame's web-ui rendering geometry supplies each
block's viewport-relative origin, including offscreen endpoints.

The pass runs above sprites, forwards palette changes and GPU memory release to the drawer, and releases its resources on disposal.
Each frame resets and fills one retained CPU buffer, then uploads the used range once. Dialogs suppress wires.
Selecting a block highlights its directly connected wires and any wires to its entry title.

## Wire rasterization

Wires follow a Bresenham staircase with one pixel per column for shallow angles or per row for steep angles.
Memory wires are solid. Callable bindings to functions, local entry titles, and exposed group entries are dashed.
Wires use a one-pixel stroke. Wires connected to the selected block use the highlighted stroke color.
Both endpoints snap to the nearest pixel. Reversing the endpoints preserves the same pixels. The comparison below
enlarges pixels 3×, with the previous rectangle coverage on the left and Bresenham rendering on the right.

![Wire rendering before and after Bresenham rasterization](images/bresenham-comparison.png)

Run the package's `build`, `test`, `typecheck`, and `test:screenshot` Nx targets to verify it.

Permanent callable wires use compiler-resolved identities. Local entry wires connect to the title of the matching
entry in the current project level. Group exposure wires retain their public identity, so forwarding and multiple
names for one dispatcher connect to the declared port.
