---
title: 'TODO: Add compiler passive data inputs for array initialization'
priority: Medium
effort: 1-2d
created: 2026-05-04
issue: https://github.com/8f4e/8f4e/issues/652
status: Open
completed: null
---

# TODO: Add compiler passive data inputs for array initialization

## Problem Description

The compiler already restores source-declared defaults through passive Wasm data segments in `initDefaults()`. It
does not accept caller-supplied bytes for that reset image. A caller producing a self-contained Wasm artifact cannot
currently bundle the bytes for an externally sourced array so that the artifact restores them on its own.

The [editor's URL loader](../../editor/plugins-web/url-loader/README.md) already fetches and caches binary data,
with the [config binder](../../editor/plugins/config-to-memory-binder/README.md) copying it into shared memory.
That runtime loading path is independent and is not being migrated by this TODO.

## Proposed Solution

Add an optional compiler input for raw byte payloads that target declared arrays by a stable compiler memory
reference. The caller owns loading and decoding; the compiler embeds the bytes in the artifact.

High-level behavior:

- Resolve each target after memory layout is known, and reject unknown targets, scalars, and payloads that do not fit
  the array's usable byte range.
- Reuse the passive data initialization path and preserve the existing zero-fill and coalescing guarantees.
- Apply payload bytes over source defaults, including zero bytes, so the compiler restores the same image on every
  `initDefaults()` call. Leave bytes outside the supplied range at their source-default values.

## Anti-Patterns

- Do not add 8f4e source syntax for asset blobs in this step.
- Do not make the compiler parse project files just to discover asset payloads.
- Do not make the compiler fetch or decode assets, or change how the editor loads assets at runtime.
- Do not serialize full zero-filled array images when only a sparse or explicit payload is needed.

## Implementation Plan

### Step 1: Define the API shape

- Add an optional compile argument or compile option for passive data inputs.
- Use an unambiguous reference into the composed memory layout, including group-qualified identities where needed.
- Represent payloads as `Uint8Array` or an equivalent byte-oriented type.
- Start at the array's first byte unless there is a concrete need for an offset. Define how duplicate or overlapping
  inputs are handled rather than depending on incidental iteration order.

### Step 2: Translate inputs into segment candidates

- Resolve each target array to its byte address and byte capacity.
- Convert each payload into an initial-memory data segment candidate at the target address plus optional offset.
- Keep this translation near the existing `initialMemoryDataSegments` pipeline so segmentation logic remains centralized.

### Step 3: Preserve initialization semantics

- Keep `initDefaults()` doing one full zero-fill before passive data loads.
- Load source-declared default segments first.
- Load external array payload segments afterward so caller-provided data wins when the same bytes overlap.
- Document the overlay order in the compiler design notes.

### Step 4: Add tests

- Compile a module with an array and an external payload, then verify memory after `initDefaults()`.
- Verify a second `initDefaults()` restores the external payload after memory was dirtied.
- Verify oversized payloads fail with a compiler error.
- Verify payloads cannot target scalar memory items.
- Verify payloads can coexist with defaults and use the documented overlay order, including zero overwrites and an
  untouched default suffix.

## Validation Checkpoints

- `npx nx run @8f4e/compiler:test`
- `npx nx run @8f4e/compiler:typecheck`

## Success Criteria

- [ ] Compiler callers can pass passive data payloads without changing 8f4e source syntax.
- [ ] Payloads can initialize specific declared arrays.
- [ ] Payload bytes participate in passive data segment emission.
- [ ] Re-running exported `initDefaults()` restores both source defaults and external array payloads.
- [ ] Invalid targets and oversized payloads are covered by tests.
- [ ] Compiler design docs explain the API and initialization order.

## Affected Components

- `compiler/src/index.ts` - compile entry point and option plumbing.
- `compiler/packages/language-spec/src/options.ts` - current public compile options.
- `compiler/packages/sub-program/packages/wasm-ir-lowering/src/` - passive data segment construction and
  `initDefaults` lowering.
- `compiler/tests/` - integration tests for memory initialization.
- `compiler/docs/compiler-design.md` - passive data input behavior and overlay order.

## Risks & Considerations

- **Target identity**: The target reference should match existing compiler memory naming rules and avoid introducing a project-file-only concept.
- **Payload ownership**: Raw bytes keep encoding responsibility with the caller, so the compiler should not reinterpret element values unless a later API explicitly asks for typed values.
- **Overlay order**: If payloads overlap source defaults, the winning write order must be intentional and documented.
- **Cache boundaries**: Reused compiler caches must not cause stale payload bytes to be emitted on a later compile.
- **Segment fragmentation**: External payload segments should use the existing coalescing path instead of inventing separate data emission rules.

## Related Items

- [Compiler memory initialization design](../../compiler/docs/compiler-design.md#memory-initialization)
- [Editor binary asset loading](../../editor/plugins-web/url-loader/README.md) (separate runtime path)

## References

- WebAssembly passive data segments and `memory.init`
- Current compiler passive data memory initialization design

## Notes

- This TODO intentionally tracks an API-level first step. Source-level `data` blocks or project-file asset syntax can be designed later once the compiler accepts caller-provided passive data payloads.
