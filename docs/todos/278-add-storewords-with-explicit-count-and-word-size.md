---
title: 'TODO: Add storeWords with explicit count and word size'
priority: High
effort: 1-2d
created: 2026-02-23
issue: https://github.com/8f4e/8f4e/issues/645
status: Open
completed: null
---

# TODO: Add storeWords with explicit count and word size

## Problem Description

`storeBytes <count>` covers contiguous byte writes, but there is no equivalent explicit instruction for contiguous multi-byte word writes.

Without a word-oriented variant, users must manually compute per-element addresses and issue repeated `store` calls, which is verbose and error-prone when building packed memory layouts.

## Proposed Solution

Add `storeWords <count> <wordSizeExpr>` as an explicit memory instruction.

The destination is at the top of the stack, as with `store` and `storeBytes`. The words are written in push order,
so the earliest value pushed goes to the lowest address.

- Stack layout before the instruction is `... , value1 , value2 , ... , valueN , dstAddress`.
- `storeWords N W` pops the destination address, then consumes `N` values.
- Consecutive words are spaced `W` bytes apart.
  - `value1 -> dstAddress + 0 * W`
  - `value2 -> dstAddress + 1 * W`
  - ...
  - `valueN -> dstAddress + (N-1) * W`
- `wordSizeExpr` resolves at compile time from a literal, a constant, or a memory metadata query such as `sizeof(buffer)`.
- Word sizes of `1`, `2`, and `4` bytes use `i32.store8`, `i32.store16`, and `i32.store`, respectively.

```8f4e
int16[] buffer 3
push 10
push 20
push 30
push &buffer
storeWords 3 2
```

```8f4e
int16[] buffer 3
push 10
push 20
push 30
push &buffer
storeWords 3 sizeof(buffer)
```

## Anti-Patterns

- Do not infer `wordSize` from stack metadata in this TODO.
- Do not mix float/int store opcode selection in this first version.
- Do not change existing `store` and `storeBytes` semantics.

## Implementation Plan

### Step 1: Reuse the Wasm store helpers
- Use the existing `i32store8`, `i32store16`, and `i32store` helpers from the Wasm IR lowering package.

### Step 2: Add `storeWords` instruction compiler
- Define the instruction in language-spec and implement its stack analysis and Wasm IR lowering.
- Validate arguments (`count` and `wordSizeExpr` required; non-negative count; supported resolved word sizes).
- Resolve `wordSizeExpr` at compile time, including queries such as `sizeof(buffer)`.
- Validate operand availability (`count + 1` stack items including destination address).
- Emit contiguous stores in correct source order with opcode chosen from `wordSize`.

### Step 3: Document the instruction
- Add docs to `compiler/docs/instructions/memory.md`.
- Add link in `compiler/docs/instructions.md`.

### Step 4: Tests
- Add happy-path tests for `wordSize` 1/2/4.
- Add invalid-argument tests (unsupported sizes, negative values, unresolved identifiers).
- Add a `sizeof(buffer)` argument test for word-size resolution.
- Add ordering and operand-underflow tests.

## Validation Checkpoints

- `npx nx run @8f4e/stack-analyzer:test`
- `npx nx run @8f4e/wasm-ir-lowering:test`
- `npx nx run @8f4e/compiler:test`

## Success Criteria

- [ ] `storeWords <count> <wordSize>` compiles and writes contiguous words with correct stride.
- [ ] `storeWords <count> sizeof(buffer)` resolves the target element word size at compile time.
- [ ] `wordSize` 1/2/4 map to correct wasm store opcodes.
- [ ] Value write order matches push order.
- [ ] Invalid arguments and insufficient operands produce compiler errors.

## Affected Components

- `compiler/packages/language-spec/src/instructionSpecs.ts`
- `compiler/packages/sub-program/packages/stack-analyzer/src/instructionAnalyzers/`
- `compiler/packages/sub-program/packages/wasm-ir-lowering/src/instructionCompilers/`
- `compiler/docs/instructions/memory.md`
- `compiler/docs/instructions.md`

## Risks & Considerations

- **Alignment behavior**: define and document behavior for unaligned addresses.
- **Signedness expectations**: clarify truncation semantics for 8/16-bit stores.
- **Scope control**: keep MVP integer-focused; float and typed variants can be separate follow-ups.

## Related Items

- **Depends on**: `docs/todos/archived/277-add-storebytes-with-explicit-byte-count.md`
- **Related**: `docs/todos/archived/146-investigate-index-arithmetic-support.md`
