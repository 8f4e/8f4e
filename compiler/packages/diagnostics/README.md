# @8f4e/compiler-diagnostics

Shared construction and transport of compiler diagnostics. Diagnostic types, source identities and semantic codes
belong to `@8f4e/language-spec`; this package owns `CompilerError`, semantic wording and source-error factories.
It depends on language-spec and does not depend on the tokenizer or compiler pipeline.

`getError(code, line, options?)` creates a semantic `CompilerError` at a source line. The line requires
`diagnosticSource` and a zero-based `lineNumber`. Options contain only `symbol`, stack item kinds/types, and
message `details`; they never supply or repair source ownership. Compiler passes preserve source ownership when
copying or substituting lines.

`reservedRootEntryError(entryName)` reports a semantic error for an entry whose name conflicts with a
compiler-generated export. It derives the message and named `project-entry` location from the entry name alone.

`syntaxErrorAt(code, message, source, line)` constructs a syntax error at an explicitly supplied source position.
Pure syntax helpers return failure data for their caller to locate. Expected source errors use the single
`CompilerError` type, whose `diagnostic` carries the explicit domain and required location.

`includeErrorAt(code, message, location)` constructs an include diagnostic using a named `IncludeErrorCode` and
a zero-based location. Include wording contains no row prefix; hosts present source coordinates from the location.

`CompilerError` and `serializeDiagnostic(error, stage, location?)` publish immutable, serializable diagnostic values.
Treat supplied records and locations as immutable after passing them to these APIs. Serialization reuses a complete
diagnostic and creates a new record when it adds a location. Worker and include transports still carry the complete
diagnostic. Unexpected exceptions become explicit internal failures,
retaining the stage, stack and any known source location. There are no empty-context or fabricated-row defaults.
If a transported internal failure has no location, serialization or a later stage boundary can attach a known one
without changing the original failure's stage or stack. Existing source and internal diagnostic locations are preserved.

Locations distinguish document rows, block rows, named project entries, include-file rows, and included symbols with
their include site. An entry location carries its project scope and entry name but no line number. Group declarations
retain their row in the owning group's `code`; composition supplies that group's
block identity and its containing project path. Hosts translate that block location directly into editor errors.
Early include validation uses `include-file` with the file id and a row
relative to that file. Its `includeSite` identifies the loading declaration when the file belongs to a project;
standalone include parsing still retains file identity. Diagnostics inside an included symbol use a row relative to
that symbol. Hosts can navigate source diagnostics and present internal or unmappable failures persistently.

Run the package's Nx `build`, `test` and `typecheck` targets from the repository root.
