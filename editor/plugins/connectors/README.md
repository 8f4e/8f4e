# Connectors plugin

`@8f4e/editor-plugin-connectors` owns input/output connector sprite layout and presentation.
Install `connectorsPlugin` to draw the widgets without requiring a GPU wire layer. Compilation and memory
resolution do not depend on connector presentation.

Connector sprites draw through the ordered block drawer registry. They follow declaration rows and group
`expose` rows, including the spacing contributed by other layout plugins. Group rows use compiler-resolved
exposures and, while compilation is pending, the current rows recorded by editor source processing.
The plugin refreshes its bindings on accepted compiler metadata changes independently of layout updates.

Sprite layout uses shared memory port metadata from `@8f4e/editor-state/memory`, including pointer inputs,
pointer-slot address outputs, public value outputs, and exposed memory on nested project groups.
Module and function connectors belong to the source block selected by the compiler's `projectBlockId`. Fixed reference
slots such as `float& input &source:output` produce input sprites at their declaration rows in modules and `#impure`
functions. Allocated pointer rows and their group exposures show an `[&]` output for the slot address.

Input `[ ]` and output `[*]` connectors are composed at runtime from the shared fill and font sprites. Both use a
three-cell `surfaceOverlay` background; input brackets use `primaryBase`, and output brackets use `secondaryBase`.
The output star selects `primaryDark3`, `primaryDark2`, `primaryDark1`, `primaryBase`, `warningBase`, or `negativeBase`
using the existing calibrated value scale. Each input submits three sprites and each output four, in the same sprite
batch. The generator does not prerender connector icons.

## Verification

- `npx nx run @8f4e/editor-plugin-connectors:build`
- `npx nx run @8f4e/editor-plugin-connectors:test`
- `npx nx run @8f4e/editor-plugin-connectors:typecheck`
- `npx nx run @8f4e/editor-plugin-connectors:test:screenshot`

Callable dependencies declared with `fn&` and exposed group entries use `[>]` connectors. Their geometry comes from
accepted callable metadata and source rows, without allocating or reading memory for the connection.
