# Config Directive Plugin

`@8f4e/editor-plugin-config-directive` supplies authored configuration through the editor's generic config provider API:

```text
; @config bin.kick SGVsbG8h
```

Schemas still determine whether the path is global or group-scoped and how the string is validated and resolved.
The provider also implements write-back through the project transaction service. Programmatic string edits use
long argument references; existing references are updated in place, independently of source history. The directive
syntax, argument position and storage policy are private to this plugin.

The default, gallery and landing editor compositions install `configDirectivePlugin` eagerly before project loading.
Custom editor compositions that support `@config` should include it in their plugin list. Omitting the plugin leaves
the directive in source but no longer interprets it as a config value.
