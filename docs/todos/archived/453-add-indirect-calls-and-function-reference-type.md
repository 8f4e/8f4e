---

title: 'TODO: Add signatures, fixed callable bindings, and exposed group entries'
priority: Medium
effort: 2-4d
created: 2026-06-11
issue: https://github.com/8f4e/8f4e/issues/947
status: Completed
completed: 2026-12-09
---

# TODO: Add Signatures, Fixed Callable Bindings, And Exposed Group Entries

## Problem Description

8f4e can call known functions directly, but modules cannot declare typed callable dependencies that the editor can
visualize as connections. Groups also keep their execution entries private. A parent needs an explicit callable
interface to schedule an inner entry while keeping the group's modules and persistent memory encapsulated.

The requested feature is a permanent binding to a target known at compile time. Runtime selection, reassignment, and
passing or storing callable values are outside this TODO's scope.

## Proposed Solution

Add named signature blocks, fixed callable bindings declared with `fn&`, and explicitly exposed group entries. Calls
through a binding use the existing `call` instruction and resolve to ordinary direct calls.

Bindings are compile-time aliases with signature and dependency metadata. They allocate no callable memory slots and
do not require WebAssembly tables, table indices, or `call_indirect`. First-class callable values and mutable callback
slots can be designed separately later.

### Signature blocks

Declare a callable's parameter and return types using the existing function conventions:

```8f4e
signature transform
param float value
signatureEnd float

signature registerWrite
param int port
param int address
param int value
signatureEnd

signature tick
signatureEnd
```

`signature NAME` / `signatureEnd` defines a type without an executable body. Parameters use `param`; zero or more return
types follow `signatureEnd` in stack order. An empty signature represents a callable with no parameters or results.
Support the same scalar and pointer types as ordinary function signatures.

Compatibility depends on the ordered parameter and return types, including pointer element types and depths.
Parameter names are documentation and do not affect compatibility. Different signature names with the same type lists
describe compatible callables. Signatures belong to their project or group scope; extend explicit `pass` declarations
to share signature names across group boundaries without ancestor lookup.

### Fixed callable bindings

Inside a module, declare a fixed callable dependency with exactly this syntax:

```8f4e
fn& signatureName functionName functionReference
```

- `signatureName` selects the expected callable type.
- `functionName` is the module-local name used by `call`.
- `functionReference` names the target function or entry; it has no leading `&`.

For example:

```8f4e
signature transform
param float value
signatureEnd float

function double
param float value
push value
mul 2.0
functionEnd float

entry main
module processor
fn& transform shape double
float out

push 0.5
call shape
store &out
moduleEnd
entryEnd
```

`fn&` permanently fixes the binding to its target and cannot be pushed, passed, returned, or stored as a value. The
declaration carries the signature and dependency metadata needed for stack analysis and editor wires. Arguments and
results follow the ordinary `call` stack convention, including existing inline arguments. Do not introduce a separate
`callRef` instruction for these bindings.

Resolve the target in the module's project or group scope. A signature selects the matching implementation of an
overloaded function; a target with incompatible parameter or return types is a compile error. Ordinary functions and
entries retain their existing scope, memory-access, and calling semantics when referenced through a binding.

### Exposing group entries

Expose an internal entry under a public callable name:

```8f4e
expose tick entry advance
```

Here `tick` is the public name and `advance` is an entry in the group's own scope. The immediate parent can bind to
`groupName:tick`. All entries have the empty parameter/result signature, so they match `signature tick` above.

```8f4e
signature tick
signatureEnd

entry main
group voice
expose tick entry advance

entry advance
module counter
int count
push count
add 1
store &count
moduleEnd
entryEnd
groupEnd

module scheduler
fn& tick advance voice:tick
call advance
moduleEnd
entryEnd
```

This group has no `main` entry, so it only advances when the scheduler calls the binding. Calling an exposed entry
does not copy or reset its modules: it operates on that particular group instance's persistent memory. Two instances
of the same template must produce references to their own entry dispatchers and memory.

Keep private entries inaccessible from the parent. Forward a child group's exposed entry explicitly at each boundary,
for example `expose tick entry child:tick`; do not allow arbitrary nested paths or ancestor lookup. Exposing an entry
does not change its automatic execution behavior or export it directly to the host. Existing memory exposures keep
their `expose NAME &module:memory` syntax. Callable exposures and `fn&` bindings need editor connectors that show the
execution dependency separately from data connections.

## Anti-Patterns

- Do not add mutable callable slots, reference arrays, callable parameters/results, or runtime reassignment to this scope.
- Do not introduce WebAssembly tables or indirect-call machinery for targets already known at compile time.
- Do not allocate memory or copy values merely to represent a permanent callable binding.
- Do not use the superseded `fn<signature>` spelling, add `&` before the `fn&` target, or require `callRef` to invoke a
  named binding.
- Do not expose every group entry implicitly or make the parent reach through private child scopes.

## Implementation Plan

### Step 1: Parse signatures and define callable binding metadata

- Add signature and fixed callable binding declarations to language-spec AST and resolution metadata.
- Parse `signature` / `signatureEnd` blocks, reusing `param` and function parameter/result type rules.
- Register named signatures per scope and support explicitly passing signature names into child groups.
- Encode the bound function signature in compiler metadata so stack analysis can validate calls through the alias.
- Resolve overloaded targets against the binding's expected signature.

### Step 2: Compose callable group exposures

- Parse `expose PUBLIC_NAME entry LOCAL_ENTRY` and explicit forwarding through a child's exposed callable name.
- Resolve callable exposures separately from memory exposures, with diagnostics at the declaration's source row.
- Give each exposed entry its existing empty parameter/result signature and preserve its group-instance identity.
- Make `groupName:publicName` available to bindings in the immediate parent while retaining private entry isolation.
- Preserve existing entry execution order, automatic `main`/`init` behavior, and root host exports.

### Step 3: Resolve fixed bindings and direct calls

- Parse module declarations as `fn& signatureName functionName functionReference`, with no target `&` prefix.
- Register fixed bindings and resolve their target functions or exposed group entries.
- Extend `call functionName` to resolve these bindings and use their signature for stack analysis.
- Resolve each call through a binding to the concrete function or group entry dispatcher and emit an ordinary direct call.
- Ensure functions, entry dispatchers, and their dependencies reachable through bound calls survive pruning.
- Validate argument count and value types during stack analysis before codegen.
- Surface clear diagnostics for missing signatures, unresolved/private targets, mismatches, and binding-name collisions.
- Keep bindings out of ordinary memory and stack-value operations; no callable storage or runtime conversion is needed.

### Step 4: Add tests and documentation

- Add compiler tests for signature blocks, fixed bindings, overload selection, and direct calls.
- Test empty, scalar, pointer, and multiple-result signatures, including compatibility independent of parameter names.
- Test entry exposures, explicit forwarding, private scope isolation, and independent state in two group instances.
- Test reachability through callable references and diagnostics for invalid signatures, targets, and calls.
- Add editor metadata and connector coverage for declared callable dependencies and exposed entry ports.
- Add example `.8f4e` programs showing a typed function binding and a scheduler calling an exposed group entry.
- Verify that binding declarations allocate no memory and calls require no tables or indirect-call instructions.
- Document permanent binding semantics and keep runtime callable values outside the initial feature.

## Success Criteria

- [x] Named `signature` blocks describe parameters and zero or more return types.
- [x] Modules declare fixed callable bindings with `fn& signatureName functionName functionReference`.
- [x] Bindings are invoked with ordinary `call`, without a new call instruction or target `&` prefix.
- [x] Groups explicitly expose entries and forward child callable exposures to their immediate parent.
- [x] Entry references retain the target group instance's persistent state.
- [x] Bindings allocate no memory, and bound calls lower to ordinary direct calls without a WebAssembly table.
- [x] Stack analysis validates bound call argument and return types.
- [x] Functions and entry dispatchers reachable through bound calls are not incorrectly pruned.
- [x] Editor wires visualize callable bindings and exposed entry connections.
- [x] Tests cover signature compatibility, overloads, group isolation, and referenced-target reachability.

## Affected Components

- `compiler/packages/language-spec/src/` - signature declarations, callable binding AST, and resolution metadata.
- `compiler/packages/project-preparser/` and `compiler/packages/sub-program/packages/tokenizer/` - signature blocks,
  callable exposures, and `fn&` declaration syntax.
- `compiler/packages/program-composer/` - signature passes, group callable exposures, and scoped target identities.
- `compiler/packages/sub-program/packages/semantic-reference-resolver/` - binding and overload resolution.
- `compiler/packages/sub-program/packages/stack-analyzer/` - callable signature checks and call stack effects.
- `compiler/packages/sub-program/packages/wasm-ir-lowering/` and function reachability/inlining passes - ordinary direct
  call targets resolved through bindings and exposed entry aliases.
- `compiler/docs/` - signature, permanent binding, and exposed entry documentation.
- `editor/` - signature block authoring, callable declaration metadata, and group entry connectors.

## Risks & Considerations

- **Scope**: `fn&` establishes a permanent dependency. Runtime callable values require a separate design and must not
  expand this implementation into storage, reassignment, or indirect dispatch.
- **Overloads**: use the named signature to resolve an overloaded target and check its return types as well.
- **Group identity**: entry references must bind to the selected instance, including through forwarded exposures.
- **Reachability**: aliases must resolve before call-graph pruning and inlining so bound calls retain their targets.

## Related Items

- [Archived TODO 435: Add polymorphic function overloads](435-add-polymorphic-function-overloads.md)
- [Archived TODO 452: Add reachability-based function pruning](452-add-reachability-based-function-pruning.md)
  records the direct-call reachability behavior that bound calls must preserve.

## Notes

- Scope confirmed on 2026-12-08: signature blocks, permanent `fn& signatureName functionName functionReference`
  bindings, ordinary direct calls, and explicitly exposed group entries. Runtime function-pointer values are deferred.
- Implemented on 2026-12-09 with compiler fixtures, scope and signature diagnostics, callable editor wires,
  serialization coverage, and a tracked browser screenshot baseline. Runtime callable values remain outside this scope.
