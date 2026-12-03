# Compilation Inputs and Published State

Editor state tracks compilation inputs and exposes compiler metadata for editor features. Actual compilation belongs
to `@8f4e/editor-plugin-compiler`, which owns scheduling, its worker, include resolution, diagnostics, and statistics.
Core has no compilation callback or built-in compilation effect.

## Input changes

`state.compilerInputRevision` advances after source edits, block creation/deletion/paste, regenerated environment
constants, saved control defaults, memory connection removal, and project loading.
Dragging advances it once on drop when saving changed position directives, even when block order is preserved.
This also covers constants precedence, execution order inside nested project groups, and which config directive wins.
Group operations and multi-block paste advance it once after updating their inputs. The revision is monotonic across
project loads and is not stored in project files.

Selection, caret movement, navigation, and layout changes without source edits leave the revision unchanged.
The project transaction service is the sole owner of revision publication; do not increment it from individual actions.

The project transaction service settles source-derived state and synchronous generated source, advances the revision once
for the final compiler-input diff, and publishes `state.projectChange` for completed project mutations. All directive edits (including favorites and
configuration), line insertions/deletions (including comments and blank lines), and changes to instruction positions
invalidate compilation. The only exemption is an in-place change to the text of existing ordinary comment-only lines,
with their positions unchanged. Directive continuation lines are directive source. Identical replacements are no-ops.

By subscribing to the revision, a compiler plugin can respond without understanding individual editing actions.
The standard compiler plugin debounces revision changes, serializes the
latest code-block tree, and ignores obsolete responses. Its `recompileDebounceDelay` setting is available only when the
plugin is installed.

## Published state and artifacts

- `state.compiler.isCompiling` indicates compilation activity independently of the last accepted `state.compiler.result`.
- `state.compiler.result.inputRevision` identifies the inputs of the last successful result, or is null before success.
  Source-line consumers compare it with `state.compilerInputRevision` to suppress outdated positions while edits compile.
- `state.compiler.result.compiledModules` and `compiledFunctions` provide compiler lookups.
- `state.compiler.result.memoryPlan`, `memoryDefaultsByModuleId`, and `projectMemoryExposuresByGroupPath` support memory consumers.
- `state.compiler.result.memoryGeneration` identifies the shared memory allocation, or is null before the first result.
- `state.info.compiler` is undefined until the compiler plugin accepts a successful result. It contains compilation
  duration, bytecode size, memory usage, and cache statistics from the last accepted result and is cleared on disposal.
- `state.codeErrors.compiler` contains diagnostics mapped to project blocks and source lines.

Source-specific views use `getCompiledModuleForCodeBlock` to match the selected definition's `projectBlockId` to the
editor block's `creationIndex`. Overridden source blocks receive no module artifacts.
The connectors plugin uses the active module's memory plan to place endpoints at the source declarations.

`getCurrentCompiledLineForCodeBlock(block, state, sourceLineNumber?)` supplies current parsed
source and stack-analysis metadata to line-based views. It checks the accepted input revision and source owner,
then looks up the requested compiler line number directly. When no line is specified, it uses the source caret's
row if source has focus, and returns no metadata while a widget has focus. Compiler line numbers remain authoritative;
source-edit invalidation determines when compilation must refresh them. Views retain source-only documentation
while a new compilation is pending. Stack-producers and tooltips share this accessor.

The plugin updates its live artifact handles and emits `compilationSucceeded` with `ProgramArtifacts` (`memoryRef`)
before publishing metadata and runtime readiness. Core consumes that event to refresh memory views; bytecode stays
on the compiler getter. The input revision and all compiler metadata are published atomically
in one `state.compiler.result` replacement while `isCompiling` remains true. After metadata subscribers finish, `compiler.isCompiling` becomes false to resume runtimes.
The published memory generation identifies the allocation, including one created during a superseded attempt.
The editor reports whether memory was recreated by comparing consecutive accepted generations. The config-to-memory-binder
plugin restores bound config values after project replacement or when the memory generation or resolved destination
layout changes, before runtimes resume.
Editor state stores no binary asset memory metadata.

Runtime environment constants arrive as root-scoped source through `envConstantContributions`; the generic env-block
renderer treats every contributor uniformly within each project scope. Runtime plugins receive compiler artifact getters
through their factories.
