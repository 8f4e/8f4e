# @8f4e/program-composer

Private compiler stage that parses recursive `ProjectObjectModel` trees, isolates group symbols, and produces one
ordered AST program for global allocation and code generation. It consumes the typed `execution` sequence directly,
expanding each group recursively at its declaration position. Later compiler stages receive the flattened module order.

Composition validates each group's editable wrapper with the preparser's flat-block validator and uses the returned
declaration keywords and source rows to parse their operands. The wrapper's template clause is syntax-checked but
never resolved during composition; its child project is already expanded.

Within each project or group, the last module with a given name replaces earlier definitions across all entries.
The composer syntax-checks all module blocks, then includes only the selected definitions in the AST and entry steps.
Each selected module retains its own entry and declaration position; earlier definitions contribute no memory, constants,
or executable code. Removing a replacement restores the preceding definition.
Every composed module AST carries a required numeric `projectBlockId` identifying its original source block.
The composer uses the supplied source-block parser (or the default tokenizer) for constants, functions, and modules.
It binds source ownership to the resulting AST lines, including their linked declaration lines, and locates syntax
failures in the current project block or included function. The parser supplies immutable, document-relative syntax;
binding and name qualification happen separately on each composition, so callers may safely reuse it.

Group names form canonical encoded paths. The root project keeps unqualified symbols, while nested symbols use readable
identities such as `audio/counter` and `audio/voices/counter`; these identities flow unchanged into compiler result maps.
Module-name segments use the language-spec character set `[A-Za-z_][A-Za-z0-9_-]*` and remain unencoded.

Named signatures remain scoped compiler metadata. Explicit `pass` declarations forward signature names alongside
function and constant namespaces. Entry exposures resolve to the selected group instance's dispatcher; forwarding
requires an exposure at every boundary. Module-local `fn&` declarations retain their names, and bound calls take precedence over passed function names. Target syntax remains structured through qualification and pass
rewriting: composition resolves symbol names or child/public-entry pairs without reinterpreting source strings.
Sub-program registration validates function and named-signature limits with one semantic validator and checks each
binding target's concrete signature. Bindings do not add synthetic functions to the global registry. Semantic reference resolution checks binding-name
collisions against planned memory, fixed references, constants, and locals before stack analysis and direct-call lowering.

This package is internal to `@8f4e/compiler` and is not a second project object model or a public compilation API.

Exposure declarations already carry their zero-based row in the owning group's source. Composition retains that
row and binds the declaration to the group's canonical scope path for memory resolution and its block ID for
diagnostics. Target validation reports ordinary block diagnostics without searching source text.

Group `init` lines remain in their owning group's `code`. The composer validates their syntax with the tokenizer and
records `projectMemoryInitializerScopes`, including the group's canonical path and its immediate parent's path. These
scoped records accompany the AST and alias table; memory-aware resolution owns target validation and initialization
facts. Initializer changes are re-read on every composition even when a caller reuses child syntax.
