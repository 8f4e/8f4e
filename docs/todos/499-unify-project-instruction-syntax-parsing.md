---
title: 'TODO: Unify project instruction syntax parsing'
priority: Medium
effort: 4-8h
created: 2026-10-14
issue: https://github.com/8f4e/8f4e/issues/1026
status: Open
completed: null
---

# TODO: Unify project instruction syntax parsing

## Problem Description

`@8f4e/project-preparser` has separate parsers for memory exposures (`expose NAME &module:memory`) and callable entry
exposures (`expose NAME entry TARGET`). Both split tokens and validate reference strings manually. Both emit structured
syntax diagnostics using the caller's source context. The entry exposure parser strips inline comments before splitting.

`pass` and `init` use `@8f4e/tokenizer` for inline comments and reference argument classification. These instructions
already share group statement classification and declaration collection in the composer. The remaining work is to
consolidate token and operand parsing for both forms of `expose` with the tokenizer path.

Named project instructions add more variants: `entry`, `group` (including its optional `use NAME` clause), and
`template` names have separate whitespace/comment splitting and name parsers.
Consolidate these lexical rules too, without moving template expansion or scope resolution out of preprocessing.

## Proposed Solution

Make the tokenizer own syntax parsing and validation for `expose`, `pass`, and `init`, and provide shared lexical
helpers for named project instructions (`entry`, `group`, and `template`). Move exposure parsing onto the
existing instruction-token and argument-classification path. Keep project block structure and exposure collection
in the preparser, and keep scoped composition and semantic resolution in their existing stages.

Use one strict exposure parser for compiler input and tolerant live-editor parsing. Consolidate duplicated collection
and diagnostic-context code where useful without introducing another project object model or compilation input.

## Implementation Plan

1. Move memory and entry exposure syntax parsing into the tokenizer. Reuse structured identifier fields for memory
   references and share lexical handling for local entries and direct child exposure names. Preserve structured errors
   and centralize the exposure-specific messages in the syntax-error registry.
2. Make the preparser delegate exposure syntax to that parser while retaining group ownership, duplicate-name
   validation, canonical exposure metadata, and original source text.
3. Update editor consumers and parser tests to use the tokenizer-owned API. Preserve tolerant handling of incomplete
   live-editor lines through the same strict parser; remove obsolete parser exports and implementations.
4. Retain the shared `pass`/`init` source-line collection and group diagnostic-context attachment in composition.
   Keep symbol lookup, scope checks, and backing-memory validation in semantic phases.
5. Replace the independent project-name parsers with shared lexical helpers. Keep each instruction's existing naming
   and argument rules explicit, handle inline comments consistently, and attach structured syntax diagnostics.
   Template definition/reference validation, expansion, and isolated scope lookup stay in the template-inlining stage;
   later compiler stages and the project model do not acquire template semantics.
6. Add focused tokenizer coverage and project fixtures for comments, whitespace, malformed operands, extra arguments,
   nested groups, and group-relative diagnostics, including named project instructions. Update affected documentation
   and snapshots.

## Success Criteria

- [ ] `expose`, `pass`, and `init` syntax is owned by the tokenizer and reuses existing token/argument parsing.
- [ ] `entry`, `group` (including its template reference), and `template` names share lexical helpers instead of independent whitespace/comment splitting.
- [ ] Inline comments and whitespace are handled consistently across project instructions while their own naming rules remain explicit.
- [ ] Template semantics stay in preprocessing; only token/argument parsing is shared with other instructions.
- [ ] Both exposure forms retain structured syntax diagnostics with the correct group and source line after migration.
- [ ] Incomplete editor lines remain tolerable without a second syntax implementation.
- [ ] Project structure, source preservation, exposure resolution, namespace passes, and initializer semantics remain intact.
- [ ] Downstream phases trust validated argument shapes instead of repeating syntax checks.
- [ ] Old parser implementations and compatibility re-exports are removed.

## Affected Components

- `compiler/packages/sub-program/packages/tokenizer/src/` and its project-instruction parsers/tests.
- `compiler/packages/project-preparser/src/` exposure parsers (`projectMemoryExposure.ts` and `projectEntryExposure.ts`),
  their exports, project-source parsing, `projectLines.ts`, and template instruction parsing.
- `compiler/packages/program-composer/src/composeProgram.ts` and composition fixtures.
- Under `editor/core/editor-state/src/`, `memory/projectGroupMemoryExposures.ts` and `project/serialization/`.
- `@8f4e/language-spec` project contracts only where shared syntax types are needed.

## Risks & Considerations

- Preserve group-relative diagnostic identity; do not substitute whole-file line numbers for block-relative locations.
- Keep syntax failures separate from semantic failures such as missing backing memory or invalid initializer scope.
- The project is unreleased: update consumers directly without compatibility wrappers, aliases, or fallback parsers.
- This task does not change instruction meanings, scope rules, initializer precedence, or supported initializer values.
  Comment and whitespace handling should become consistent rather than retaining accidental parser differences.
- This remains planning work. The shared structural reader and template scope traversal cleanup do not implement
  this instruction/name parsing migration.

## Validation Checkpoints

- Run tokenizer, project-preparser, program-composer, and compiler tests through Nx.
- Run editor-state tests for group connectors, project import/export, and incomplete source lines.
- Run affected Nx typechecks and Biome on changed TypeScript files.

## Related Items

- [PR #1019](https://github.com/8f4e/8f4e/pull/1019) introduced `init` and simplified `expose`, revealing the
  inconsistent parsing paths.
- [Archived TODO 378](archived/378-make-parser-stateful-for-block-pairing-and-owning-block-context.md) records the
  completed parser-context and diagnostic-ownership work.
