# Module Block

## module

The module instruction begins a module block with the provided name.

### Examples

```
module demo
moduleEnd
```

### Usage

Modules are the primary unit of code organization in 8f4e. Each module:

- Has a name scoped to its project or group; the last definition with that name wins
- Can contain memory declarations, constants, and executable code
- Has its own namespace that can be imported by other modules using `use`

Bind another module's memory in a declaration and use the local name in executable instructions. For example,
`int& input &source:out` binds `input` to the address of `source:out`, and `push *input` reads its current value.
See [fixed reference slots](../declarations-and-locals.md#fixed-reference-slots) for typed bindings and target queries.

### Example Module

```8f4e
8f4e/v1

constants env
const SAMPLE_RATE 48000
constantsEnd

entry main
module oscillator
use env
const FREQUENCY 440.0
float phase 0.0
float increment FREQUENCY/SAMPLE_RATE

; Update phase
push phase
add increment
store &phase
moduleEnd
entryEnd
```

## Module overrides

When multiple modules have the same name in one project or group, the last definition replaces the entire earlier module. Earlier definitions contribute no executable code, memory, or constants. The selected module executes once at its own position, in its own entry, unless it uses [`#skipExecution`](../../directives.md#skipexecution). Skipping execution preserves the selected definition and its memory.

```8f4e
8f4e/v1
entry main
module oscillator
float out 0.25
moduleEnd

module oscillator
float out 0.5
moduleEnd

module output
float* input &oscillator:out ; Points to the selected module's out (0.5).
moduleEnd
entryEnd
```

Selection follows declaration order across all entries in the same scope. The editor serializes blocks from left to right, then top to bottom, so moving a module to the right makes it take precedence.

All memory references and `use` imports resolve against the selected module. Declarations from earlier versions are not merged; references to memory or constants absent from the selected version are errors. Modules in different groups remain independent even when they share a name.

The editor preserves live memory across implementation switches when the program's module set and memory layout remain unchanged. Changed defaults are applied without resetting other values; changing only the generated code size does not reset memory.

Every definition is syntax-checked. Only selected definitions proceed to semantic resolution and compilation.

## moduleEnd

The moduleEnd instruction ends a module block.

### Examples

```
module demo
moduleEnd
```

### Notes

- Every `module` instruction must have a corresponding `moduleEnd`
- Code outside of module blocks is not allowed (except config and constants blocks)
