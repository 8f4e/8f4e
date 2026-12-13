# @8f4e/memory-default-resolver

`@8f4e/memory-default-resolver` resolves memory declaration defaults after memory layout and memory references are resolved.

The package reads the completed `@8f4e/memory-planner` layout and the `@8f4e/memory-reference-resolver` report.
The plan supplies declarations in layout order, each with its type and source line. The report supplies resolved
default and initializer arguments.

An unresolved default for a named scalar produces `Unresolved memory default value.` An unresolved reference in the
first argument of a scalar declaration produces `Invalid memory identifier.` Unresolved array entries produce
`Unresolved array initializer value.`

```ts
const memoryDefaultsByModuleId = resolveMemoryDefaults({
	memoryPlan,
	memoryReferences,
});
```

The result is the `memoryDefaultsByModuleId` record: scalar defaults, array initializer defaults, and explicit-default
flags keyed by module and declaration id. The input needs only the memory-reference report's
`declarationSourcesByModuleId` facts. Pointer element counts remain owned by the memory-reference pass; orchestration
passes those facts directly to semantic resolution, stack analysis, and compiled output.

This package does not decide addresses, validate duplicate declarations, resolve memory references, or compile instructions.
