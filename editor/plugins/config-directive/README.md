# Config Directive Plugin

`@8f4e/editor-plugin-config-directive` supplies authored configuration through the editor's generic config provider API:

```text
; @config bin.kick SGVsbG8h
```

Schemas still determine whether the path is global or group-scoped and how the string is validated and resolved.
This textual provider supplies authored strings and encodes native byte arrays as base64 when writing them back.
The provider also implements write-back through the project transaction service. The service keeps short arguments
inline, compacts arguments longer than 64 characters, and updates existing references in place independently of
source history. The directive syntax and argument position are private to this plugin.

The default, gallery and landing editor compositions install `configDirectivePlugin` eagerly before project loading.
Custom editor compositions that support `@config` should include it in their plugin list. Omitting the plugin leaves
the directive in source but no longer interprets it as a config value.
