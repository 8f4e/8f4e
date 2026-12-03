# Binary Asset Config Plugin

`@8f4e/editor-plugin-bin-config` only registers a group-scoped configuration namespace for embedded asset strings:

```text
; @config bin.kick SGVsbG8h
```

The values are ordinary authored strings, conventionally containing base64. This plugin does not decode them, display
them, or copy data into runtime memory. It is independent of the hex editor and config-to-memory binding plugins.
The default and gallery editor compositions lazy-load it when the project
contains `@config bin.*`, including in unopened groups. A custom host can install `binConfigPlugin`.
