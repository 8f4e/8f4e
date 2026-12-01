# @8f4e/compiler-worker

Web Worker wrapper around the 8f4e compiler for live coding. It orchestrates compilation, memory creation, and memory diffing so the editor can push incremental updates efficiently.

## Responsibilities

- Run compilation off the main thread.
- Forward compiler-initiated include resolution requests to the browser and cache immutable sources for the worker lifetime.
- Allocate shared memory from the compiler's emitted import limits and report the actual allocated byte count.
- Compare program and memory structure changes.
- Produce memory diffs for runtime updates.

Each result includes a worker-local `memoryGeneration` that advances on shared memory creation and remains unchanged
on reuse. The `memoryDefaultWriteVersions` map tracks cumulative writes of changed declaration defaults within that
generation, keyed by allocation-unit address; it starts empty after initialization on a new memory instance. These
versions let consumers detect memory changes even if the editor skips an intermediate compilation result.
