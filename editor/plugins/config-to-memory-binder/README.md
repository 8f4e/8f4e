# Config-to-Memory Binder Plugin

`@8f4e/editor-plugin-config-to-memory-binder` binds a resolved binary config value to a runtime memory buffer:

```text
; @config bin.kick SGVsbG8h
; @bind bin.kick &player:buffer
```

Resolved binary `Uint8Array` values are copied directly. The binding resolves group-local config in the owning scope or global
config regardless of namespace. Within a module, `&buffer` refers to its own declaration; qualified memory names
and group aliases resolve relative to the owning group. Bare memory identifiers also work.

Each binding copies its bytes into the destination up to the allocated length. Changing the source value or adding
a binding copies the affected data. Memory recreation, project replacement, and changes to resolved destination
allocations reapply every configured binding after the accepted compilation. Ordinary recompilations and runtime
writes to existing memory do not cause another copy. Removed, absent or invalid values do not clear memory.
Missing or invalid config values and destinations absent from the accepted memory layout are reported on the directive.
A pending binary source waits without a diagnostic or memory write. When bytes arrive, the binder
copies them into the current allocation and reapplies the binding if compilation changes the layout.

The plugin does not own config schemas, data editing, or a memory allocation policy. The default and gallery editor
compositions lazy-load it when `@bind` appears anywhere in the project. Custom hosts supply a live getter:

```ts
import { createConfigToMemoryBinderPlugin } from '@8f4e/editor-plugin-config-to-memory-binder';

const plugin = createConfigToMemoryBinderPlugin({
	getMemoryBytes: () => (memory ? new Uint8Array(memory.buffer) : undefined),
});
```
