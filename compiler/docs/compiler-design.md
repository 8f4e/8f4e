# Compiler Design

Internal notes about compiler architecture and intended phase boundaries.

## Compile-Time Folding Pipeline

Constant resolution and memory reference resolution each own the expressions they can evaluate. Later passes consume the resolved values.

The intended pipeline is:

1. Source code
2. Parsed AST
   - contains literals, identifiers, references, and compile-time expression forms
3. Constant namespace pass
   - resolves constants from literals, already-resolved constants, and constant-only expressions
   - does not consult memory declarations, memory metadata, or memory addresses
4. Memory planning and reference resolution
   - assigns declaration addresses in one linear memory and resolves address and pointer-count metadata
   - records resolved memory operands as literal argument facts and supplies the values for memory initialization
5. Semantic reference resolution
   - applies constant and memory reference facts and resolves bindings in executable instructions
   - executable module operands use the current module's memory and declared bindings
6. Compilation / codegen
   - instruction compilers mostly see literals or true runtime identifiers

In short:

- source code
- AST with literals and expressions
- original AST plus resolved value reports
- compilation

## Declaration and Execution Handoff

The tokenizer records explicit function signatures in the AST. Function registration uses those signatures to select
the last declaration for each scoped name and parameter signature, and collects its imports, exports, and impurity flags.
Only selected functions proceed to constant and memory reference resolution. Semantic reference resolution then
assigns source binding identities and produces executable bodies. These bodies exclude parameter/local declarations,
source block markers, memory declarations, and compiler directives. Loop defaults are already explicit, and module
execution directives are recorded as metadata.

Source operand shorthand is normalized while producing executable bodies: arithmetic operands and inline call arguments become ordinary resolved pushes followed by stack-only instructions. Operations are identified by body position, separately from the source-line provenance they retain. This permits several executable operations for one source instruction without overwriting execution facts. Push operations contain only literals or resolved targets; deferred identifiers do not enter executable bodies.

Stack analysis consumes executable bodies and returns operation-indexed execution facts. Its public source stack view groups those operations by source line, preserving the original instruction and reporting only the source stack values consumed and produced by that instruction. Local pointer facts are keyed by binding
identity, without WebAssembly indexes. It validates returns against registered signatures and never reconstructs
imports, exports, parameters, or module execution metadata.

Source-only function structure rules, including parameter ordering, duplicate directives, and imported function bodies,
are checked during tokenization. Duplicate symbols and resolved signature limits remain semantic checks.

## Wasm Module Lowering and Optimization

After stack analysis and assertion planning, `@8f4e/wasm-ir-lowering` produces one symbolic Wasm module. Each defined
function has a signature, locals, and instructions. Lowering represents scheduled module cycles, entry dispatchers,
and the memory initializer as ordinary functions. Calls and exports refer to symbolic function IDs. The module also
carries the shared memory import and passive data segments, which `memory.init` references by ID.

Lowering guards dynamic memory accesses by default. Set `enableMemoryGuards: false` to emit direct accesses
and let Wasm trap on out-of-bounds addresses. Explicit address-clamping instructions retain their behavior.

`@8f4e/wasm-ir-pruner` starts from the exported functions, keeps their transitive callees and compacts unreferenced
local slots in the retained bodies. Parameters keep their original slots. Pruning runs by default and can be disabled
with `enableWasmPruning: false`.

`@8f4e/function-inliner` analyzes the lowered call graph. It folds private functions with one call site and scalar leaves,
keeps recursive calls, and reapplies function reachability after each successful round when pruning is enabled.
It remaps locals, restores zero values where callee locals may be read before assignment, and redirects returns
through a typed exit block. The 50,000-slot limit includes parameters, locals, and lowering temporaries.

`functionInlining.maxExpansionOperations` limits each expansion in lowered Wasm operations, including argument stores
and local initialization. By default, each caller can grow by up to 128 operations from inlining bodies that are
exported or have multiple call sites. Set `functionInlining.maxCallerGrowth` to apply an explicit per-caller limit to
all expansions across rounds. Set `enableFunctionInlining: false` to retain ordinary calls throughout the module.

`@8f4e/wasm-codegen` assigns function, type, and data indices and encodes the module. Source ASTs and stack reports are
assembled separately as compiler metadata, including for source functions that the optimizer eliminates.

## Design Rule

Compile-time expressions should have one owner.

If a value can be resolved during semantic normalization, downstream instruction compilers and helper paths should not re-resolve it again.

Constant expressions have a narrower owner than general compile-time expressions. `const` values should resolve in a constant-only pass; memory metadata queries and address references belong to later memory-aware normalization.

## Memory Initialization

The compiler initializes declared program memory with WebAssembly bulk-memory instructions.

The exported `initDefaults` function is responsible for restoring the full declared initial memory image. Its expected sequence is:

1. Clear the declared memory range with one `memory.fill(0, 0, requiredMemoryBytes)`.
2. Copy passive data segments into memory with `memory.init`.

The initial `memory.fill` is part of the contract. It makes implicit defaults cheap and gives repeated `initDefaults()` calls the same reset semantics as a fresh memory instance for declared program memory.

All declarations share the one `host.memory` import. `requiredMemoryBytes` covers the complete unrounded footprint.
Lowering computes the page limits once, and the compile result reports the limits from the IR that codegen emits.

### Passive Data Segments

Passive data segments contain only bytes that must differ from the cleared zero image.

The compiler skips:
- implicit zero scalar defaults
- implicit arrays with no initializer values
- explicit array initializer entries whose encoded bytes are all zero

The compiler retains:
- non-zero scalar defaults
- explicit zero scalar defaults
- non-zero explicit array initializer entries

Array declarations are encoded sparsely. For example:

```text
int[] huge 1000000 1
```

allocates one million `int` elements, but only emits passive data for the first element. The remaining elements are restored by the initial full-memory zero fill.

Initializer values are prefix-based: `int[] values 4 1 2` initializes elements `0` and `1`; elements `2` and `3` are zero after `initDefaults()`.

### Segment Coalescing

The segment builder emits small candidate segments for data that must be copied. A later merge pass sorts candidates by byte address and coalesces neighboring candidates.

The current coalescing policy merges gaps of up to `32` zero bytes. Those gap bytes are safe to include because the target memory has already been cleared before any passive data is copied.

This balances:
- fewer passive data entries and fewer `memory.init` calls
- avoiding large zero payloads for sparse arrays and buffers

The coalescing threshold is an implementation detail, not a language-level guarantee. Runtime-visible behavior is the restored memory image after `initDefaults()`, not the number or shape of passive data segments.

### Ownership Boundary

Memory clearing and passive data segmentation are separate responsibilities:

- `memory.fill` restores the zero baseline for the whole declared memory range.
- passive data segments restore non-zero/default bytes over that baseline.
- segment coalescing only optimizes byte payload shape.

Do not add per-array or per-range zero-fill logic unless a measured optimization requires changing this contract.


## Native Assertion Planning

Native assertions are recognized and stack-checked in either flag mode. Semantic resolution resolves the required
`assertEqual` expected argument as a push; stack analysis checks it against the actual stack operand. With
`enableAssertions: false`, lowering drops the actual value without emitting the expected push. With the flag enabled,
lowering adds that push before the callback, and sub-program orchestration plans typed host imports and static assertion sites
from resolved executable bodies and stack facts. These are signature requests, without numeric function/type indices.
Backend layout planning then includes them with user imports and assigns final function indices once.

The composer records original block names and canonical group paths as required metadata on composed ASTs, alongside
qualified symbols. Assertion planning combines these identities with physical source lines, project block IDs, and
included-source provenance.
The emitted compiler result exposes that lookup only when assertions are enabled. Callbacks, result collection,
memory/reset policy, and execution scheduling belong to consumers.
