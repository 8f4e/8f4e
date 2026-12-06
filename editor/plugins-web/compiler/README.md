# Compiler Plugin

`@8f4e/editor-plugin-compiler` owns compilation scheduling, worker communication, include resolution, current
WebAssembly artifacts, diagnostics, statistics, and memory writes for one editor instance.

Construct it before dependent plugins, then install its `plugin` first:

```ts
import initEditor from '@8f4e/editor-core';
import { createCompilerPlugin } from '@8f4e/editor-plugin-compiler';
import { createButtonPlugin } from '@8f4e/editor-plugin-button';
import { Engine } from 'glugglugglug';

const compiler = createCompilerPlugin({ resolveInclude });
const editor = await initEditor(canvas, {
	renderer: new Engine(canvas),
	plugins: [compiler.plugin, createButtonPlugin({ writeMemory: compiler.writeMemory })],
});
```

The factory returns stable `getMemory`, `getCodeBuffer`, `getAssertionSites`, and `writeMemory` handles alongside
`plugin`. Pass individual handles to feature factories or runtime definitions. Before the first successful compilation,
memory is `null`, bytecode is empty, assertion sites are undefined, and memory writes do nothing. The worker is created
only when compilation begins. A factory instance installs once; create a new instance for each editor.

Call `writeMemory({ byteAddress, valueType }, value)` with the target's `TypedValueKind`.
The writer follows the current WebAssembly memory through replacement and growth.
Concurrent direct access still requires coordinated atomic operations at the shared-memory boundary.

The default worker uses Vite's `?worker` import. Hosts can inject `createWorker: () => Worker`; `resolveInclude` is
also injected at construction. The public editor options contain no callback bag. Editor state receives internal browser callbacks from core; the compiler
plugin receives its worker and include dependencies directly. The [compiler worker](packages/compiler-worker/README.md)
owns the worker protocol and compilation dispatch, and builds as the separate `@8f4e/compiler-worker` package.

## Input revisions and result events

Source edits, project loading and undo/redo, block insertion/removal, execution changes, regenerated environment
constants, and saved control defaults advance `compilerInputRevision` after their derived state is updated.
Directive edits and source-line insertions, deletions,
or reordering always invalidate compilation. In-place ordinary comment text edits, navigation, and layout changes
without source edits leave the revision unchanged.

The plugin subscribes to the revision, debounces changes, and serializes the latest root code-block tree, including nested
projects. The default delay is 500ms; projects can set `; @config recompileDebounceDelay 120`. The plugin registers
its optimization and debounce schemas together through `store.registerConfigSchemas` and releases them on disposal.
The debounce setting accepts integers greater than or equal to zero. Compilation always requests stack analysis and
enables assertions when the root project declares a `test` entry or a function exported as `test`.
Group entries named `test` remain local; groups placed inside the root test entry run their own `main` as part of that test.

Each active compilation contributes `{ id: 'compiler', message: 'Compiling...' }` through `loading.add` after
debounce. Success and failure report their respective terminal status; superseded attempts and disposal cancel
pending work. Sequential attempts replace the same ID. Results and finish timestamps remain in state independently of presentation.

For an accepted result, the plugin first updates its artifact handles and emits `compilationSucceeded` with the
`ProgramArtifacts` needed for rendering: `memoryRef`. Core consumes that event to refresh memory views; bytecode stays
on the compiler getter. The plugin replaces `state.compiler.result` in one store update containing all compiler lookups,
memory plans/defaults, project exposures, and memory generation, while `isCompiling` remains true. Every metadata
subscriber sees the complete result without notifying compilation-progress subscribers.
Once those subscribers finish, the plugin sets `compiler.isCompiling` false so runtimes resume,
then publishes statistics and diagnostics. The config-to-memory-binder plugin observes the result and restores
bound config values after project replacement or when shared memory or the resolved destination layout changes, before runtimes run,
regardless of subscription order.

The plugin publishes `state.info.compiler` when it first accepts a successful compilation. The record remains undefined
until then, including when the first compilation fails. Compilation progress is published through `state.compiler.isCompiling`.

Each input change invalidates outstanding results immediately, including during the next debounce interval. The plugin
runs one worker compilation at a time because the worker shares memory and its host-owned syntax and include caches
across requests; edits arriving during compilation coalesce into the latest snapshot once its debounce interval has
elapsed. Superseded
successes and failures cannot replace handles, rendering artifacts, compiler metadata, or diagnostics. Failed current
compilations retain the previous memory, bytecode, and statistics and publish the diagnostic instead.

`getDiagnostics().compilationErrors` exposes the plugin's readonly array of immutable `CompilerDiagnostic` records for
the current completed input revision. A retained array continues to represent that result after a later compilation or
disposal. The plugin projects the diagnostic locations into generic editor errors through `codeErrors.compiler` and removes
that contribution on disposal. Included-source errors target the include declaration while retaining the include
and symbol in the message. Internal failures and document errors without an editor target remain global errors.
Exposure failures arrive with their owning group path and source row and map directly to scope errors. Diagnostic
presentation does not need editor state or source text to locate declarations.
Inline message layout and drawing belong to `editor-plugin-error-messages`.

## Wasm optimization

Memory access guards are enabled by default. Use `; @config compiler.memoryGuards.enabled false` to emit direct
memory accesses for the project. With guards disabled, out-of-bounds accesses trap in Wasm.

Pruning removes unreachable functions and unused local slots by default. Use
`; @config compiler.wasmPruning.enabled false` to disable it independently of inlining.

The editor inlines eligible functions by default. Use `; @config compiler.functionInlining.enabled false` to disable
inlining for the project, or set it to `true` to enable it explicitly. Changes to these settings trigger compilation.

```8f4e
; @config compiler.functionInlining.maxExpansionOperations 24
; @config compiler.functionInlining.maxCallerGrowth 64
```

Both limits accept non-negative integers, including zero. `maxExpansionOperations` caps each replacement, including
argument stores and local initialization. `maxCallerGrowth` caps the total additional operations from inlining in
each caller. Both limits count lowered Wasm operations. The default caller budget allows 128 extra operations
from duplicating bodies. An explicit caller-growth limit applies to all expansions. Each replacement has no size
limit unless configured.

## Lifecycle

Editor initialization installs plugins before loading initial content. On editor disposal, core sends `dispose` to
dispose execution plugins before releasing compiler resources. Plugins are released in reverse installation order, so dependent
feature plugins shut down before the compiler. Compiler cleanup removes its revision subscription, telemetry record, and configuration schemas,
cancels the debounce, ignores late results, rejects pending worker requests, and terminates its worker. Cleanup also
runs after initialization failures and when another plugin's disposer throws.

Run `npx nx run @8f4e/editor-plugin-compiler:build|test|typecheck` from the workspace root.
