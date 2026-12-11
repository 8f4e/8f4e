# S-curve wires plugin

Install `createSCurveWiresPlugin()` from `@8f4e/editor-plugin-s-curve-wires` to render pixelated S-shaped connections. It
resolves its own connections from compiler metadata and live memory, independently of connector presentation.
Endpoints follow the blocks' rendered positions, including offscreen blocks.
Dashed callable wires use compiler identities to connect bindings to function headers, exposed group entry rows, and
local entry titles.
Memory wires are solid.

Compositions that omit entry titles can use `createSCurveWiresPlugin({ entryWires: false })`.

The drawer batches one GPU instance per wire by segment budget. Its vertex shader interpolates between the endpoints
along a cubic S-curve with horizontal tangents at both connectors and an inflection at the midpoint. Horizontal and
vertical connections use one straight segment.
The fragment shader draws a one-pixel staircase without blending shared join pixels twice. Wires entering or leaving
the selected block use the highlighted stroke color. Dialogs hide all wires.

Palette changes, GPU memory release, and disposal follow the editor's render-layer lifecycle. Verify with
`npx nx run @8f4e/editor-plugin-s-curve-wires:test:screenshot`.
