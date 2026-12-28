# @8f4e/tokenizer

`@8f4e/tokenizer` parses a single compiler source block into a validated AST.

```ts
const syntax = parseSourceBlock(sourceLines);
```

The tokenizer owns source-to-AST parsing and syntax-level validation that can be decided from tokens, block placement, or argument shape alone. It also exports focused syntax helpers for argument parsing, memory-reference token classification, and instruction argument validation.

Memory metadata queries (`count`, `sizeof`, `min`, and `max`) use one argument parser and share the
`metadata-query` reference kind. Each node carries the operation in `query`, the target scope and identifiers,
and a `dereferenceDepth` of `1` for local pointees or `0` otherwise.

`parseInstructionTokens(line, lineNumber)` returns a `SyntaxResult<string[]>` for source-editing tools.
It preserves quoted strings and escape sequences and stops at an unquoted comment delimiter. It does not validate
instruction names or argument shapes; use `parseLine` when a validated AST line is needed.

`findInstructionCommentStart(line)` returns the first unquoted semicolon's offset, or `-1` if there is no comment.
Source-editing tools can use the same quote and escape rules as the tokenizer without parsing an instruction.

Public syntax validation helpers return `{ ok: true, value }` or `{ ok: false, issue }`. The issue contains a syntax code,
message and a source-relative line when available. Source-owning callers construct diagnostics from that failure
data. `parseSourceBlock` returns a `SourceBlockParseResult`, which guarantees a block-relative line on failure even
for empty source. It does not bind source ownership. The returned document-relative syntax is immutable and can
be supplied to the compiler through a `SourceBlockParser` callback. The program composer binds the current block or
include ownership and turns syntax failure data into located compiler diagnostics.

This package owns:

- Source line tokenization and AST construction.
- Source block structure validation.
- Function parameter ordering, imported declaration structure, and import/export directive uniqueness.
- Instruction placement and syntax-level argument validation.
- Literal, identifier, compile-time operand, string literal, pointer-depth, and memory-reference token parsing.

This package does not own:

- Project document parsing. That belongs to `@8f4e/project-preparser`.
- Constant resolution, memory reference resolution, or memory layout planning.
- Symbol resolution, scope checks, stack analysis, type compatibility, or code generation.
- Semantic compiler errors that require compiler state.
- Caching or reuse policy: callers can supply a parser that retains parsed syntax independently of the tokenizer.

Syntax errors belong to `src/syntax/syntaxError.ts`; semantic errors belong to later compiler phases.

Instruction placement comes from `InstructionPlacement` in `@8f4e/language-spec`. The main loop tracks the phase of the
current source block (`directives`, then `parameters`, then `body`) and moves it forward from each line's `prologue`
metadata. Lines without that metadata start the body. Comments and blank lines never reach this check, so they do not
close a prologue. Placement in the current block is validated first; prologue violations are reported only when the
instruction is allowed in that block.

Function declaration checks run while the function AST builder consumes parsed lines. The builder validates
declarations against the import/export metadata, and collects typed parameters and return types into the AST's
`signature`. Later stages use that signature for registration and check whole-program
constraints such as conflicting export names.
