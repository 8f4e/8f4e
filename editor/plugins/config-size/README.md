# Config Size

`configSizePlugin` contributes the byte length of a resolved binary config value
to the generated constants in the owning project group.

```
; @size bin.kick KICK_SIZE
```

The value may come from any config provider. A pending binary source contributes zero until its
bytes arrive. Unknown paths and non-binary values still produce diagnostics.
The plugin does not fetch files, inspect memory or write config values. It refreshes its
constants when a directive or its resolved value changes.
Changes that leave the size the same do not trigger recompilation.
