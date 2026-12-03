# Config Size

`configSizePlugin` interprets a resolved string config value as base64 and contributes its decoded
byte length to the generated constants in the owning project group.

```
; @size bin.kick KICK_SIZE
```

The value may come from any config provider. The plugin does not fetch files, inspect memory or
write config values. It refreshes its constants when a directive or its resolved value changes.
Changes that leave the size the same do not trigger recompilation.
