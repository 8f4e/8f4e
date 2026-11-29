# S-curve wires plugin

Install `sCurveWiresPlugin` from `@8f4e/editor-plugin-s-curve-wires` in place of the straight or loose wire plugin.
The default, gallery and landing editor compositions load it after the first render. It resolves its own connections
from compiler metadata and live memory, independently of the other wire renderers and connector sprites. Endpoints
follow the blocks' rendered positions, including offscreen blocks.

The drawer batches one GPU instance per wire. Its vertex shader interpolates between the endpoints along a cubic
S-curve with horizontal tangents at both connectors and an inflection at the midpoint. Horizontal and vertical
connections stay straight. The shader generates a bounded number of short segments, and the fragment shader
draws a pixel-aligned staircase without blending the shared join pixels twice. Normal connections use one pixel;
connections to the selected input block use two pixels and the highlighted stroke color. Dialogs hide the wires.

Palette changes, GPU memory release, and disposal follow the editor's render-layer lifecycle. Verify with
`npx nx run @8f4e/editor-plugin-s-curve-wires:test:screenshot`, `npx nx run @8f4e/editor-default:test:screenshot`,
and `npx nx run @8f4e/8f4e-website:test:browser`.
