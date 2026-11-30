---
title: 'TODO: Decouple language-spec from WASM output contracts'
priority: Medium
effort: 1-2d
created: 2026-06-16
issue: https://github.com/8f4e/8f4e/issues/951
status: Open
completed: null
---

# TODO: Decouple Language-Spec From WASM Output Contracts

## Problem Description

`@8f4e/language-spec` should describe 8f4e source and shared compiler facts without requiring a specific backend. The
Wasm function-type registry is now private to the emitter, and the compiled-function metadata no longer exposes
Wasm function or type indices. Do not reopen those changes.

What remains is ownership of the Wasm-specific contracts that are still public:

- Symbolic IR and the Wasm function signature shape shared between lowering, optimization, and emission.
- Emitted bytes and Wasm memory import limits in `CompileResult`, separate from its source and layout metadata.
- Host and worker result types that carry `WebAssembly.Memory` and emitted bytes.
- The `WASM_MEMORY_PAGE_SIZE` re-export and the dependency on `@8f4e/compiler-wasm-utils`.

## Proposed Solution

Keep language-spec focused on source-level and target-neutral language facts:

- AST and parsed instruction shapes.
- source-level function value types and signatures.
- instruction metadata that is true before choosing a backend.
- diagnostic codes and shared diagnostic data shapes.
- target-neutral memory layout facts such as declaration addresses, sizes, and element types.

Give the Wasm IR a backend-owned home that lowering, optimization, and codegen can all import without depending on
the emitter implementation. Put public artifact and host/worker contracts at their existing consumer boundaries
instead of forcing unrelated clients to import codegen. Keep source-only compiled module and function metadata in
language-spec where it is shared independently of emitted bytes.

## Anti-Patterns

- Do not move target-neutral memory layout facts out of language-spec only because the current backend is WASM.
- Do not make future bytecode targets depend on `@8f4e/compiler-wasm-utils`.
- Do not preserve compatibility re-exports in language-spec for moved Wasm-only contracts; migrate consumers to the
  owning boundary.
- Do not hide WASM-specific names behind generic names while the shape still encodes WASM concepts.

## Implementation Plan

### Step 1: Classify Language-Spec Exports

- Audit language-spec exports for target-neutral language facts versus WASM backend contracts.
- Decide which package should own each WASM-specific type or constant.
- Keep source-level names in place when only the comments mention WASM but the data is target-neutral.

### Step 2: Move Wasm IR and emission contracts

- Move the symbolic IR and Wasm function type signature together, accounting for all backend stages that exchange them.
- Move emitted bytes and shared-memory import limits out of the language-spec contract. Keep the public compile
  result in the compiler-facing API and compose it with the target-neutral metadata it already returns.
- Point backend consumers directly to the owner of the Wasm page-size constant, then remove the language-spec
  re-export and its Wasm utility dependency once no references remain.

### Step 3: Move Wasm host-memory contracts

- Move worker and runtime result types that carry host memory and emitted code out of language-spec to the boundary
  that produces and consumes them.
- Update compiler-worker, runtime packages, CLI, and tests to import WASM runtime contracts from the WASM-specific owner.

### Step 4: Validate Package Boundaries

- Confirm language-spec no longer imports WASM utilities.
- Confirm WASM codegen still owns all WebAssembly emission details.
- Confirm target-neutral compiler passes can depend on language-spec without pulling in a backend.

## Validation Checkpoints

- `rg -n "@8f4e/compiler-wasm-utils|WebAssembly|WASM|Wasm|wasmIndex|typeIndex|FunctionTypeRegistry|byteCode|codeBuffer" compiler/packages/language-spec/src`
- `npx nx run @8f4e/language-spec:test`
- `npx nx run @8f4e/language-spec:typecheck`
- `npx nx run @8f4e/wasm-codegen:test`
- `npx nx run @8f4e/compiler:test`
- `npx nx run @8f4e/editor-webapp:build`

## Success Criteria

- [ ] `@8f4e/language-spec` has no dependency on `@8f4e/compiler-wasm-utils`.
- [x] The WASM function-type registry is private to the emitter.
- [x] Compiled-function source metadata no longer carries Wasm function or type indices.
- [ ] Symbolic Wasm IR and emitted artifact contracts no longer live in language-spec.
- [ ] Host-memory and worker contracts that carry `WebAssembly.Memory` are not exported from language-spec.
- [ ] Target-neutral language, AST, diagnostics, and memory layout facts remain available without importing a backend.
- [ ] Existing compiler, codegen, worker, runtime, and app builds pass after import updates.

## Affected Components

- `compiler/packages/language-spec` - loses WASM-only output/runtime contracts.
- `compiler/packages/wasm-codegen` and the Wasm IR lowering and optimization packages - backend IR and artifact
  contracts.
- `compiler/src` - should remain an orchestrator using target-neutral contracts and the WASM backend API.
- runtime and compiler-worker packages - may need import updates for WASM-specific result/runtime types.

## Risks & Considerations

- **Boundary mistakes**: memory layout facts can look WASM-specific because WASM is the first backend. Keep logical layout
  in the source-of-truth package unless a field truly describes emitted WASM.
- **Type churn**: public type imports may move. Keep user-facing compiler imports stable where the compiler facade
  already owns the public contract, and document any intentional changes.
- **Naming drift**: when a moved type keeps a WASM-specific name, keep that explicit rather than introducing generic
  aliases too early.

## Related Items

- [Wasm codegen extraction](https://github.com/8f4e/8f4e/pull/818)
- [Private Wasm type registry](https://github.com/8f4e/8f4e/pull/1591)
- [Compiler diagnostics extraction](archived/459-extract-compiler-diagnostics-package.md)
- [Remaining target-neutral compiler type questions](https://github.com/8f4e/8f4e/issues/1570) (separate scope)
