# Binary Asset Config Plugin

`@8f4e/editor-plugin-bin-config` only registers a group-scoped configuration namespace for binary data:

```text
; @config bin.kick SGVsbG8h
; @loadUrl bin.snare https://example.com/snare.pcm
```

The schema declares binary leaves, which config resolution normalizes into `Uint8Array` values from base64 text
or native bytes. This plugin does not decode them, display them, or copy data into runtime memory. It is independent
of the hex editor and config-to-memory binding plugins.
The default and gallery editor compositions lazy-load it when the project
contains `@config bin.*` or `@loadUrl bin.*`, including in unopened groups. The default editor also matches
`@loadLocal bin.*`. A custom host can install `binConfigPlugin`.
