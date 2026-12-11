# URL Loader

`urlLoaderPlugin` provides read-only native `Uint8Array` configuration values by downloading the URL contents.
The loader never encodes downloaded data as base64.

```
; @config load.baseUrl https://example.com/samples/
; @load bin.kick kick.pcm
; @load bin.snare snare.pcm
```

Write an HTTP or HTTPS directory URL with a trailing `/` to display an inline file picker. It reads
`index.json` in that directory. Publish a `files` array with paths relative to the directory.
Labels are optional and used for display. The picker spans the code area, with a scrollbar at the
right edge of the block when the list overflows.

```json
{
  "files": [
    { "path": "drums/kick.pcm", "label": "Kick" },
    { "path": "drums/snare.pcm" }
  ]
}
```

In edit mode, selecting a file adds or updates the third argument in project source. A saved selection
loads directly from the directory even if the listing is unavailable. A directory without a selection
supplies no config value. When publishing on a different origin, enable CORS on the listing and
on the files.

```txt
; @load bin.kick https://example.com/samples/ drums/kick.pcm
```

The loader registers the optional, group-scoped `load.baseUrl` configuration path. The base is a directory
whether or not its path ends in a slash. A relative base is resolved against the browser page's base URL.
Without a configured base, relative loads use the browser page directly. Nested groups do not inherit a
parent's base. Absolute load URLs are independent of it; root-relative paths use its origin, and standard
URL resolution handles relative path segments.

The destination path must be accepted by an installed binary config schema. Normal config scope and
source precedence apply. Multiple declarations may share a resolved URL; they issue one download, and
unreferenced downloads are released. In-flight downloads are cancelled when no longer needed or
when the plugin is disposed. Editing the configured base changes only loads whose resolved URLs change.
Failures are reported at the declaring directive.

The browser's existing `8f4e-url-assets` CacheStorage cache is used when available. The plugin
contributes loading indicators but doesn't interact with compiler metadata or memory. Downloaded
values are transient; project serialization retains authored base and load declarations, not the downloaded bytes.
