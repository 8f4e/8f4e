# @8f4e/compiler-worker

Web Worker wrapper around the 8f4e compiler for live coding. It orchestrates compilation, memory creation, and memory diffing so the editor can push incremental updates efficiently.

## Responsibilities

- Run compilation off the main thread.
- Forward compiler-initiated include resolution requests to the browser and cache immutable sources for the worker lifetime.
- Reuse validated source-block syntax across compilations by supplying a cached parser to the compiler.
- Allocate shared memory from the compiler's emitted import limits and report the actual allocated byte count.
- Compare program and memory structure changes.
- Produce memory diffs for runtime updates.

The worker owns the memory lifecycle and patch contracts: `memoryAction` describes whether the shared memory was
reused or recreated, and the worker's private memory-change records describe which defaults to patch. The compiler
only reports the memory layout and defaults of the newly compiled program.

Each result includes a worker-local `memoryGeneration` that advances only when shared memory is created. Reusing the
memory, including patching changed defaults, retains its generation. Consumers can detect replacement of their
storage even if the editor skips an intermediate compilation result.

The worker's syntax cache uses exact source lines, including documentation, as its keys. Identical blocks share
syntax even when their owning project scopes differ. The compiler attaches current source locations and resolves
project-dependent semantics independently for each use. A successful compilation retains only the syntax it used;
a failed compilation leaves the last successful cache intact. Invalid syntax is never cached. The worker reports
cumulative hit and miss counts, including lookups performed by failed attempts.
