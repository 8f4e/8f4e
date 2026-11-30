# @8f4e/wasm-codegen

Serializes a lowered Wasm module. It assigns function, type, and data segment indices, encodes instructions, and
returns the assembled binary. The compiler gathers source metadata separately.

The emitter keeps its type registry private. Function signatures and multi-result block signatures share one
type section, with indices assigned in first-use order.
