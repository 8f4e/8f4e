# URL Loader

`urlLoaderPlugin` provides read-only native `Uint8Array` configuration values by downloading the URL contents.
The loader never encodes downloaded data as base64.

```
; @load bin.kick https://example.com/kick.pcm
```

The destination path must be accepted by an installed binary config schema. Normal config scope and
source precedence apply. Multiple declarations may share a URL; they issue one download, and
unreferenced downloads are released. In-flight downloads are cancelled when no longer needed or
when the plugin is disposed. Failures are reported at the declaring directive.

The browser's existing `8f4e-url-assets` CacheStorage cache is used when available. The plugin
contributes loading indicators but doesn't interact with compiler metadata or memory. Downloaded
values are transient; project serialization retains the URL declaration, not the downloaded bytes.
