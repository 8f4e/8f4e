# @8f4e/language-spec

`@8f4e/language-spec` contains shared language contracts and target-independent facts for the compiler pipeline.

This package is the place for data and types that describe the 8f4e language itself:

- AST, argument, diagnostic, and compiled-output contracts, including parsed callable and entry-exposure targets.
- `ProjectObjectModel` and its project block, group, entry, identity, and include-resolver contracts.
- Instruction names, instruction specs, source argument shape rules, stack signatures, and instruction effects.
- Memory declaration types, memory data contracts, and memory layout metadata types.
- Function type limits and signature helpers, and compiler option contracts.
- Compiler error codes and shared error metadata.
- Assertion host import names and default no-op bindings (`IGNORED_ASSERTION_IMPORTS`) for hosts that ignore assertions.

The package is intentionally declarative. Other compiler packages import these facts so they agree on the same language model.

`InstructionPlacement` declares where an instruction may appear, and the tokenizer enforces it. Its `prologue` field
covers source order: a block moves through `sourceBlockPhases` and never goes back. `prologue.phase` is the latest
phase that stays open after the instruction, and `required` rejects the instruction once that phase has closed.
Directives require `directives` and `param` requires `parameters`. `const` and `use` close the directive prologue but
leave `parameters` open, and may also appear in the body. Any instruction without `prologue` starts the body.

`ProjectObjectModel` contains the shared block collections and entries. Only a `ProjectGroupObjectModel` has its
own `code` for the group wrapper and declarations; the root project has no standalone source.
Published projects expose immutable block collections, entry tables, source arrays, and exposure records.
Build new values for edited branches and share unchanged source.

`FunctionSignature.parameters` contains `{ name, type }` entries in declaration order.
Function identities and WebAssembly types depend only on the parameter types. When stack analysis is
requested, call lines expose `CompiledStackAnalysisLine.resolvedCall` with the selected target ID and its complete
function signature, including calls to generated entry dispatchers.
Named `SignatureAST` blocks live in `ProjectObjectModel.signatures`. A module's `fn&` declarations describe permanent
callable connections; compiled modules expose their resolved targets and signatures through `callableBindings`.
`projectEntryExposuresByGroupPath` describes public group entry ports and their concrete dispatcher identities.
Bindings allocate no memory, and source calls through them resolve to ordinary direct calls.
`SemanticCallLine.callTarget` carries the concrete function metadata for a fixed binding, or the validated arity
for ordinary overload selection. Module-local bindings do not introduce entries in the global function registry.
`CallableTargetArgument.target` retains a symbol name or a child group/public-entry pair from tokenization.
`ProjectEntryExposure.target` distinguishes local entries from child public entries. Composition qualifies and
resolves these typed targets without reinterpreting their source spelling.

Stack reports expose readonly snapshots and operand facts. Independent snapshots can share unchanged values and
their address and pointee metadata.

The Wasm IR contracts describe a complete module with symbolic function and data references. The compiler result
carries the emitted Wasm binary alongside source and semantic metadata for functions and modules.
IR instructions and signature types are immutable values that compiler passes and the encoder can share.

Source ASTs, including parsed operands, line and block metadata, and function signatures, are read-only contracts.
The compiler may share syntax objects across parsed and compiled results. Consumers read these objects without
mutating them; compiler stages construct new metadata when a transformation needs a different value.

This package does not own:

- Parsing source text into ASTs. That belongs to `@8f4e/tokenizer`.
- Parsing `.8f4e` text into `ProjectObjectModel` or resolving include source. That belongs to
  `@8f4e/project-preparser` behind the public compiler API.
- Compiler pass orchestration. That belongs to `@8f4e/compiler`.
- Memory layout, constant resolution, memory reference resolution, default resolution, stack analysis, or code generation.
- Host memory allocation, reuse, and incremental default patches. The editor compiler worker owns its live memory lifecycle.
- WebAssembly byte encoding helpers or WASM-specific section construction.

When adding a new shared truth, prefer deriving it from an existing spec table when possible instead of creating a second source of truth.
