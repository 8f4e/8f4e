# @8f4e/tokenizer

`@8f4e/tokenizer` parses a single compiler source block into a validated AST.

```ts
const ast = compileToAST(sourceLines, {
	kind: 'block', projectBlockId: 7, projectGroupPath: '',
}, cache, cacheKey);
```

The tokenizer owns source-to-AST parsing and syntax-level validation that can be decided from tokens, block placement, or argument shape alone. It also exports focused syntax helpers for argument parsing, memory-reference token classification, block classification, and instruction argument validation.

Memory metadata queries (`count`, `sizeof`, `min`, and `max`) use one argument parser for local targets, targets
in other modules, and local pointees.

`parseInstructionTokens(line, lineNumber)` returns a `SyntaxResult<string[]>` for source-editing tools.
It preserves quoted strings and escape sequences and stops at an unquoted comment delimiter. It does not validate
instruction names or argument shapes; use `parseLine` when a validated AST line is needed.

`parseDirectiveLineRecords(line)` recognizes standalone and trailing directive comments, including multiple
`@name` directives in one comment. The result includes `records` and the offset of the first unquoted semicolon
(`commentStart`, or `-1` when there is no comment). It excludes full-line function documentation from directive parsing.
Project parsing and editor source handling share these lexical records; their callers own directive meaning
and any multi-line argument handling.

Public syntax validation helpers return `{ ok: true, value }` or `{ ok: false, issue }`. The issue contains a syntax code,
message and a source-relative line when available. Source-owning callers construct diagnostics from that failure
data. `compileToAST` requires the source owner and throws a located `CompilerError` on invalid source.
Each AST line retains its `diagnosticSource`. The AST cache stores document-relative syntax, and each compilation
binds a detached tree to its current block or include without changing earlier compilation results.

This package owns:

- Source line tokenization and AST construction.
- Source block structure validation.
- Function parameter ordering, imported declaration structure, and import/export directive uniqueness.
- Instruction placement and syntax-level argument validation.
- Literal, identifier, compile-time operand, string literal, pointer-depth, and memory-reference token parsing.
- Optional AST caching for repeated compilation of unchanged source blocks.

This package does not own:

- Project document parsing. That belongs to `@8f4e/project-preparser`.
- Constant resolution, memory reference resolution, or memory layout planning.
- Symbol resolution, scope checks, stack analysis, type compatibility, or code generation.
- Semantic compiler errors that require compiler state.

Syntax errors belong to `src/syntax/syntaxError.ts`; semantic errors belong to later compiler phases.

Function declaration checks run while the function AST builder consumes parsed lines. The builder records whether the
body has started, validates declarations against the import/export metadata, and collects typed parameters and return
types into the AST's `signature`. Later stages use that signature for registration and check whole-program
constraints such as conflicting export names.
