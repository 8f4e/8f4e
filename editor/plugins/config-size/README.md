# Config Size

`configSizePlugin` contributes the byte length of a native binary value or decoded base64 config string
to the generated constants in the owning project group.

```
; @size bin.kick KICK_SIZE
```

The value may come from any config provider. The plugin does not fetch files, inspect memory or
write config values. It refreshes its constants when a directive or its resolved value changes.
Changes that leave the size the same do not trigger recompilation.
