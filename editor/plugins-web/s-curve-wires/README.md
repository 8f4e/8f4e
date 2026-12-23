# S-curve wires plugin

Install `sCurveWiresPlugin` from `@8f4e/editor-plugin-s-curve-wires` to render pixelated S-shaped connections. Wire
endpoints use the same compiler-derived ports as connector sprites and follow rendered block positions, including
offscreen blocks. The plugin tracks connections independently of connector presentation.
Dashed callable wires use compiler identities to connect bindings to function headers, exposed group entry rows, and
local entry titles.
Solid memory wires connect fixed reference slots in modules and impure functions to the exact memory declarations
they bind. Pointer wires follow the address currently stored in memory.

The drawer batches one GPU instance per wire by segment budget. Its vertex shader interpolates between the endpoints
along a cubic S-curve with horizontal tangents at both connectors and an inflection at the midpoint. Horizontal and
vertical connections use one straight segment.
The fragment shader draws a one-pixel staircase without blending shared join pixels twice. Wires entering or leaving
the selected block use the highlighted stroke color. Solid memory wires carry ten-pixel highlights every 80 pixels
from the target memory declaration toward the pointer or fixed reference. The drawer samples its own clock once when
submitting the wire batches, advancing the phase by one pixel every 16 milliseconds. The animation
indicates the dependency direction and uses the palette highlight color, with greater contrast on selected connections.
The host's reduced-motion preference at UI initialization disables the moving highlights. Callable wires retain static dashes.
Dialogs hide all wires.

Palette changes, GPU memory release, and disposal follow the editor's render-layer lifecycle. Run the package's
`test` target to verify connection tracking and `test:screenshot` to verify rendering.
