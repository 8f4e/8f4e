# Slider Plugin

`@8f4e/editor-plugin-slider` provides a slider control:

```text
; @slider <memoryAddress> [min] [max] [step]
```

The target can be an allocated address (`&gain`) or a bare fixed reference (`gain` declared with `float&` or `int&`).
Fixed references resolve to their backing module, including when saving slider values to code.

The default range is `0..127` for integer memory and `0..1` for floating-point memory. An optional positive step snaps
values within the range. Each slider adds two rows below its directive and fills the block's available content width.
Clicks and drags update runtime memory; the handle reads live memory on each frame.
In edit mode, click or drag a slider, or move the source caret up or down into its gap, to focus it. Left and Right
adjust its live value by the declared step, or by one for integers and one percent of the range for floats. Up and Down
continue through the layout; Escape returns to the source caret. Both ends are reachable even when the range is not
a multiple of the step. Pointer interaction in view mode does not acquire focus. Keyboard changes do not rewrite source.

Ranges may descend: `; @slider &gain 100 0` puts `100` on the left and `0` on the right.

```ts
import { createSliderPlugin } from '@8f4e/editor-plugin-slider';

const editor = await initEditor(canvas, { ...options, plugins: [createSliderPlugin({ getMemory, writeMemory })] });
```

Each installation owns its slider geometry and memory bindings in a private
`slidersByBlock` map, plus its active drag. A capture listener consumes slider movement before viewport panning.
Bindings refresh independently when accepted compiler metadata changes.
The **Save slider values to code** menu action updates the original declaration defaults, including references through
group aliases, and preserves inline comments. When saving a floating-point slider at an endpoint, it uses the
configured endpoint even if it is not aligned with the step. Runtime dragging leaves source text unchanged.

Disposal removes compiler and layout subscriptions, layout contributions, the drawer, menu action, and event listeners. Generic parsing, layout, memory resolution,
and declaration editing remain in core.

```bash
npx nx run @8f4e/editor-plugin-slider:build
npx nx run @8f4e/editor-plugin-slider:test
npx nx run @8f4e/editor-plugin-slider:typecheck
npx nx run @8f4e/editor-plugin-slider:test:screenshot
```

The host supplies `writeMemory(target, value)` for control input and `getMemory()` to read the current compiler memory when saving defaults.
