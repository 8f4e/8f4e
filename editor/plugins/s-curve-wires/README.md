# S-curve wires plugin

Install `sCurveWiresPlugin` from `@8f4e/editor-plugin-s-curve-wires` to render pixelated S-shaped connections. It
resolves its own connections from compiler metadata and live memory, independently of connector presentation.
Endpoints follow the blocks' rendered positions, including offscreen blocks.

The drawer batches one GPU instance per wire by segment budget, preserving compositing order between different
stroke colors. Its vertex shader interpolates between the endpoints along a cubic S-curve with horizontal tangents
at both connectors and an inflection at the midpoint. Horizontal and vertical connections use one straight segment.
The fragment shader draws a pixel-aligned staircase without blending the shared join pixels twice. Normal connections
use one pixel; connections to the selected input block use two pixels and the highlighted stroke color. Dialogs hide
the wires.

Palette changes, GPU memory release, and disposal follow the editor's render-layer lifecycle. Verify with
`npx nx run @8f4e/editor-plugin-s-curve-wires:test:screenshot`.
