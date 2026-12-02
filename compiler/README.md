# @8f4e/compiler

Core compiler that transforms an 8f4e project into WebAssembly plus runtime metadata.

## Quickstart

After completing the [repository setup](../CONTRIBUTING.md#getting-started), build the compiler and its dependencies
from the repository root. `@8f4e/compiler` is a workspace package in this checkout.

```sh
npx nx run @8f4e/compiler:build
```

Save the following as `quickstart.mjs` in the repository root:

```js
import { compileProject, parseProjectSource } from '@8f4e/compiler';

const project = parseProjectSource(`8f4e/v1
entry main
module counter
int value 41
push &value
push value
push 1
add
store
moduleEnd
entryEnd

function double
#export
param int value
push value
push 2
mul
functionEnd int
`);

const firstResult = await compileProject(project);
const { minPages, maxPages } = firstResult.memoryImportLimits;
const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
const { instance } = await WebAssembly.instantiate(new Uint8Array(firstResult.codeBuffer), {
	host: { memory },
});

instance.exports.initDefaults();
instance.exports.main();

const valueAddress = firstResult.memoryPlan.modules.counter.memory.value.byteAddress;
console.log(new DataView(memory.buffer).getInt32(valueAddress, true)); // 42
console.log(instance.exports.double(21)); // 42
```

Run it with `node quickstart.mjs`; it prints `42` twice. The compiler reports the emitted memory import limits in
`memoryImportLimits` for host allocation. Call `initDefaults()` before invoking entries so declared defaults, such as
`41`, are present. The `byteAddress` field is measured in bytes, and the `true` argument to `getInt32` selects
little-endian reads.

The compiler always imports shared memory. Hosts supply matching memory created with `shared: true` and an explicit
maximum; ordinary memory cannot satisfy the compiled import.

Next, see [standard-library includes](docs/standard-library.md#include-syntax) and supply `resolveInclude` to load their
source text. For executable assertions, see the [testing instructions](docs/instructions/testing.md) and
[@8f4e/test-runner](../tools/test-runner/README.md). The [compiler design](docs/compiler-design.md) describes the pipeline in
more detail.

Tooling can resolve the exported `@8f4e/compiler/docs` and `@8f4e/compiler/test-fixtures` collection directories
through `import.meta.resolve`. Individual Markdown files and `*.test.8f4e` fixtures are also available by package
subpath, for example `@8f4e/compiler/docs/instructions/stack.md`.
The benchmark runner resolves `@8f4e/compiler/package.json` to label measurements with the compiler version.

## Compilation boundaries

Expected source failures throw `CompilerError` from `@8f4e/compiler-diagnostics`. Its `diagnostic` contains a
`kind: 'source'`, the `syntax`, `semantic` or `include` domain, a code, message and required location. Locations
identify a document row, project block row, included symbol and include declaration, or a named entry in a project
scope. An entry-table diagnostic identifies its entry name and scope without a code-block row. Source rows are
zero-based within the identified source.

Worker and host boundaries use `serializeDiagnostic(error, stage)` from that package. It preserves complete source
diagnostics and reports unexpected exceptions as `kind: 'internal'`, retaining their stage and stack without
inventing a source row. See the [diagnostics package](packages/diagnostics/README.md) for construction and transport.

```text
.8f4e text -> parseProjectSource --\
                                    ProjectObjectModel
editor state ---------------------/         |
                                             v
                                      compileProject
                                             |
                                             v
  program-composer (recursive traversal, parsing, symbol isolation, declaration-ordered module/group expansion)
                                             |
                                             v
  private global compiler stages
  -> WebAssembly emission
  -> CompileResult
```

`parseProjectSource(source)` inlines scope-local group templates in source text, then converts the expanded `.8f4e` representation to the compiler-owned `ProjectObjectModel`. See [group templates](docs/source-syntax.md#group-templates).
`compileProject(project, options)` compiles that object model directly. Editors that already hold typed blocks can skip
the text representation without invoking a second block-classification or whole-project preparation step.

`ProjectObjectModel` is defined by `@8f4e/language-spec`. Each scope owns an `entries` name table (including empty entries)
and one `execution` sequence containing
`type: 'module'` and `type: 'group'` nodes, each with an id and entry membership. Modules and groups share declaration
order. The separate `functions`, `constants`, `includes`, `notes`, and `unknown` collections retain
hoisted declarations and non-executable blocks. `getProjectModules(project)` and `getProjectGroups(project)` select
only direct children of the corresponding type, retaining their relative order.

The composer walks `execution` in order and builds a dispatcher plan for every local entry. At a group node, the
child's `main`, when present, is called from the node's parent entry; the child's `init`, when present, is called from
the parent's `init`. Other child entries run only through explicit local calls. Missing `main` is valid and contributes
no automatic work. Root entries are host exports; child entries have scoped identities. Empty entries remain valid.
The root name `initDefaults` is reserved for the generated memory initializer; child entries may use that name.

For example, with `voiceA` and `voiceB` in `synth`'s `main`, `rootA`, `synth`, `rootB` executes as
`rootA -> synth/voiceA -> synth/voiceB -> rootB`. Functions and constants remain hoisted, and memory
references do not reorder execution. The editor creates this ordered model from spatial position at each scope.

Composition qualifies nested module, function, and constant-namespace names so sibling groups may reuse
source-level names safely. It hands one flattened validated-AST program to the compiler, allowing memory addresses,
function indexes and type indexes to be planned once. Resolved entry plans pass through semantic compilation to
emission without reconstructing project scopes. Each composed module carries its canonical `executionEntryName`,
which code generation forwards to the compiled module result. Project parsing establishes structure and parsed group
metadata; composition consumes those typed nodes directly. Module/function syntax is parsed at its own tokenizer
boundary. Later stages trust these outputs and consume the established order without reclassifying source blocks or
reconstructing group structure.

Groups can make a parent constants-block namespace available locally with `pass <namespace> [alias]`. The pass is
explicit at every parent-to-child boundary and preserves the name unless an alias is supplied; each consuming block
still imports it with the ordinary `use` instruction using the local name. The compiler resolves passes as qualified
namespace aliases, so it does not copy constants or inject declarations into block ASTs.

Groups publish memory to their enclosing project with `expose <name> &<child>:<memory>`. The target can be a memory
item on a direct module or a public exposure on a direct child group. If a module and child group share the target
name, the last declaration in the group's execution order wins. The selected declaration must provide the
requested memory item or public exposure.

Exposures are symbolic aliases. References such as `&audio:level` resolve to the original backing declaration and
allocate no additional memory. Group and target names follow the source module-name rules.
`CompileResult.projectMemoryExposuresByGroupPath` retains the source target names, the canonical backing module ID,
and the backing `PlannedMemoryDeclaration` for editors and other hosts.

Inside a group, `init &<exposed-memory> <number>` overrides a scalar declaration's default without changing its source.
An address value, as in `init &input &source:output`, resolves against the immediate parent project. Initializers share
ordinary default conversion and `initDefaults()` timing.

## Public API quickstart

The following example completes the whole lifecycle with only the public `@8f4e/compiler` entry point. It parses a
self-contained `8f4e/v1` document, so no editor state, include resolver, or project file is required.

```js
import { compileProject, parseProjectSource } from '@8f4e/compiler';

const source = `8f4e/v1

function double
#export
param int value
push value
push value
add
functionEnd int

entry main
module counter
int value 41
push &value
push value
push 1
add
store
moduleEnd
entryEnd`;

const project = parseProjectSource(source);
const result = await compileProject(project);

const { minPages, maxPages } = result.memoryImportLimits;
const memory = new WebAssembly.Memory({ initial: minPages, maximum: maxPages, shared: true });
const { instance } = await WebAssembly.instantiate(result.codeBuffer, { host: { memory } });

instance.exports.initDefaults();
instance.exports.main();

const address = result.memoryPlan.modules.counter.memory.value.byteAddress;
const counter = new DataView(memory.buffer).getInt32(address, true); // 42
const doubled = instance.exports.double(21); // 42
```

Four details make the example work:

- `initDefaults()` writes declaration defaults into linear memory. Call it before invoking any entry, otherwise
  `counter` reads the allocation's initial zeroes instead of `41`.
- `result.requiredMemoryBytes` is the unrounded memory footprint. Use `result.memoryImportLimits` to allocate
  memory in 64 KiB WebAssembly pages; it reports the exact minimum and maximum encoded in the module.
- `result.memoryPlan.modules.counter.memory.value.byteAddress` is the byte address of a declaration. Hosts read it
  from their own view of `memory.buffer`; 8f4e stores integers little-endian, so pass `true` to `getInt32`.
- `#export` publishes the `double` function under its source name, which becomes `instance.exports.double`.

All compiled programs import shared `host.memory`, so JavaScript hosts must provide memory created with
`shared: true` and an explicit maximum. This applies to compiler fixtures, CLI execution, and editor runtimes.

Each call to `compileProject` is independent of previous compilations. Hosts that process repeated source blocks may
supply a `parseBlock` function of type `SourceBlockParser` in the compiler options. The default `parseSourceBlock`
parses a single block into validated, document-relative syntax and can be wrapped by the host to reuse that syntax.

```js
import { compileProject, parseSourceBlock } from '@8f4e/compiler';

const result = await compileProject(project, { parseBlock: parseSourceBlock });
```

The parser returns a `SourceBlockParseResult`: `{ ok: true, value }` with a validated syntax tree or `{ ok: false, issue }`
with source-relative syntax failure data, including its required line location. Providers may reuse immutable results
for identical source. Syntax data in both parser and compiler results is read-only, including nested operands and
function signatures. The composer attaches current project and include locations, and the compiler resolves symbols
and runs all semantic and emission passes on each invocation. The host owns any reuse policy and its statistics; the
[editor compiler worker](../editor/plugins-web/compiler/packages/compiler-worker/README.md) supplies its own cached parser.

From here, [`docs/source-syntax.md`](docs/source-syntax.md) covers the document format,
[`docs/directives.md`](docs/directives.md) covers directives such as `#export`, and
[`docs/instructions/testing.md`](docs/instructions/testing.md) covers native assertions. Projects that pull in shared
code pass a `resolveInclude` callback to `compileProject`, and [`docs/standard-library.md`](docs/standard-library.md)
lists the helpers those includes provide.

## Compiler Passes

```text
composed, validated ASTs
  -> check module identities
  -> resolve constants
  -> plan module/declaration addresses in one memory
  -> resolve memory references, pointer element counts, and defaults
  -> register functions and resolve semantic references
  -> analyze stacks and plan assertions/functions
  -> emit module/function bytecode and passive initialization segments
  -> assemble WebAssembly and runtime metadata
```

Module execution retains the composer-provided order; memory layout allocates modules alphabetically by id.
Semantic resolution and stack analysis consume the authoritative memory plan and pointer counts directly. Codegen
consumes resolved bodies and stack reports without replaying source declarations.

## Runtime memory

Compiled programs import one WebAssembly linear memory as `host.memory`. All module declarations share this address
space. The memory planner lays modules out alphabetically by id, while module execution follows the composer-provided
order. `CompileResult.requiredMemoryBytes` reports the unrounded footprint and `memoryImportLimits` reports the
emitted page limits. `initDefaults()` initializes the declared range.

Each module in `CompileResult.memoryPlan` lists every allocation in `declarations`, including anonymous
declarations. The numeric declaration ID is its index in that list. Each declaration carries its source line in
`source`. Use the module's `memory` lookup for names and the declaration ID for defaults and pointer metadata.
Named declarations must be unique within their module.

Layout addresses and counts use fixed 4-byte allocation units. Typed element widths remain independent of that grid:
one `float64` occupies two units, while four `int8[]` elements fit in one unit. See
[allocation units and API migration](docs/allocation-units.md) for the layout fields and renamed public APIs.
