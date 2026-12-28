# URL Loader

`urlLoaderPlugin` provides read-only native `Uint8Array` configuration values by downloading the URL contents.
The loader never encodes downloaded data as base64.

```
; @config loadUrl.baseUrl https://example.com/samples/
; @loadUrl bin.kick kick.pcm
; @loadUrl bin.snare snare.pcm
```

Add `browse` after an HTTP or HTTPS URL to show an inline file picker. A file URL loads the file and
lists its containing directory. A directory URL ending in `/` starts the picker with no file selected.

```txt
; @loadUrl bin.kick https://example.com/samples/ browse
```

The picker reads `index.uri` from the directory as a
[`text/uri-list`](https://www.iana.org/assignments/media-types/text/uri-list): one absolute file URL per line.
Serve it with `Content-Type: text/uri-list`. The picker accepts HTTP and HTTPS files, including files in other
directories or origins, and displays their decoded filenames. Blank lines and lines beginning with `#` are
ignored. Publish CRLF line endings; the reader also accepts LF and CR.

```text
# Drum samples
https://example.com/samples/drums/kick.pcm
https://example.com/samples/drums/snare.pcm
```

If the index returns HTTP 404 or 410, the picker shows an empty list. The picker spans the code area,
with a scrollbar at the right edge of the block when the list overflows. Click the up or down button
to scroll one file at a time.

In edit mode, selecting a file replaces the URL in project source and keeps `browse`. If the file is under
the configured `loadUrl.baseUrl`, the loader writes its path relative to that base, even when the previous
`@loadUrl` URL was absolute. Otherwise, it preserves the authored URL form when that still resolves to the
selected file. It downloads the selected file and uses the `index.uri` of its containing directory.
The file loads even if its directory listing is unavailable.

```txt
; @config loadUrl.baseUrl https://example.com/samples/
; @loadUrl bin.kick drums/kick.pcm browse
```

When publishing on a different origin, enable CORS on the listing and the files.

The loader registers the optional, group-scoped `loadUrl.baseUrl` configuration path. The base is a directory
whether or not its path ends in a slash. A relative base is resolved against the browser page's base URL.
Without a configured base, relative loads use the browser page directly. Nested groups do not inherit a
parent's base. Absolute load URLs are independent of it; root-relative paths use its origin, and standard
URL resolution handles relative path segments.

The destination path must be accepted by an installed binary config schema. Normal config scope and
source precedence apply. A valid declaration marks its destination pending while awaiting file selection
or download. A failed download keeps the destination pending and reports the error at the directive.
An empty file supplies a resolved zero-length array.

Multiple declarations may share a resolved URL; they issue one download, and
unreferenced downloads are released. In-flight downloads are cancelled when no longer needed or
when the plugin is disposed. Editing the configured base changes only loads whose resolved URLs change.

The browser's existing `8f4e-url-assets` CacheStorage cache is used when available. The plugin
contributes loading indicators but doesn't interact with compiler metadata or memory. Downloaded
values are transient; project serialization retains authored base and load declarations, not the downloaded bytes.
