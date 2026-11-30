---
title: 'TODO: Decide whether to add a compile-time int cast helper'
priority: Medium
effort: 4-8h
created: 2026-06-11
issue: https://github.com/8f4e/8f4e/issues/948
status: Open
completed: null
---

# TODO: Decide whether to add a compile-time `int(...)` cast helper

## Current Behavior

Compile-time [`round(...)`, `floor(...)`, and `ceil(...)`](../../compiler/docs/prefixes.md) already produce integer
constants. The [reverb example](../../examples/src/projects/audio/reverb.8f4e) now uses `round(113*CLOUDS_RATIO)`
to size a delay buffer, so its original need for compile-time conversion is covered.

These helpers do not provide a single operation that truncates toward zero for both signs: truncation gives `1`
for `1.9` and `-1` for `-1.9`. Runtime [`castToInt`](../../compiler/docs/instructions/conversion.md#casttoint) is not
available when evaluating compile-time expressions.

## Decision

Find a concrete compile-time use case that needs truncation toward zero for both signs and is not adequately served
by the existing helpers. Decide whether that use case justifies an additional `int(...)` spelling. Record the
decision either way; the reverb example does not need to change.

## Implementation Scope If Adopted

- Reuse compile-time argument parsing and folding for literals, constants, and supported expressions. Produce an
  integer constant without emitting code or changing runtime `castToInt`.
- Support the same applicable positions as the rounding helpers, including constant declarations, array sizes,
  `push`, and loop counts. Preserve address safety metadata only where it remains valid after conversion.
- Test positive and negative fractions, malformed or non-compile-time arguments, and integer-only argument positions.
  Run the compiler and examples-integration tests through Nx.

## Success Criteria

- [ ] The decision states whether an exact compile-time truncation helper is needed and why.
- [ ] If adopted, tests verify truncation toward zero for both signs and preserve existing rounding and runtime behavior.

## Related Items

- [Archived TODO 379: Add exponentiation to compile-time expressions](archived/379-add-exponentiation-support-to-compile-time-expressions.md)
- [Archived TODO 432: Centralize compile-time metadata query resolution](archived/432-centralize-compile-time-metadata-query-resolution.md)
