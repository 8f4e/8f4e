# Loose wires plugin

Install `createLooseWiresPlugin()` from `@8f4e/editor-plugin-loose-wires` to render sagging connections. It resolves
its own connections from compiler metadata and live memory, independently of connector presentation. Block endpoints
follow their rendered positions, including when blocks are offscreen. The connection tracker observes accepted compiler
metadata changes separately from settled block layouts. Dashed callable wires connect to function headers, exposed
group entry rows, and local entry titles by their compiler identities. Entry-title endpoints follow the active level's
entry bounds. Memory wires are solid.

The drawer batches one instance per wire. Its vertex shader calculates a downward sag from the horizontal span (capped
at 96 canvas pixels) and generates short segments. Its fragment shader draws one-pixel strokes on the pixel grid and
skips shared starts so translucent joins do not darken. Nearly vertical connections stay straight. Selecting a block
highlights its directly connected incoming and outgoing wires with the highlight stroke color. Selecting a block in an
entry also highlights the callable wires attached to its title. Dialogs hide all wires.

Set `; @config looseWires.slack 0.5` in the project to tune the sag as a fraction of each wire's horizontal span.
The built-in default is `0.25`; `0` draws straight wires, and values above `1` are treated as `1`.
Hosts can use `createLooseWiresPlugin({ defaultSlack: 0.5 })` to change the fallback when the project doesn't specify
one.

Palette changes, GPU memory release, and disposal follow the editor's render-layer lifecycle. Verify with
`npx nx run @8f4e/editor-plugin-loose-wires:test:screenshot`.
