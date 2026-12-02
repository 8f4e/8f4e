# URL Assets Plugin

`@8f4e/editor-plugin-url-assets` fetches binary data from URLs into runtime memory. For lazy
installation, match raw `@config urlAssets.*` directives with project scope, including configuration added during editing
and inside unopened groups. Detection uses cached parsed directives across the complete project tree. The plugin stays installed until
editor disposal. Custom hosts can install it through the standard plugin list:

```ts
import { createUrlAssetsPlugin } from '@8f4e/editor-plugin-url-assets';

const plugin = createUrlAssetsPlugin({
	getMemoryBytes: () => memory ? new Uint8Array(memory.buffer) : undefined,
});
```

The memory getter reads the current buffer whenever bytes are copied, including after memory replacement or growth.
The plugin itself owns browser `fetch`, CacheStorage (`8f4e-url-assets`), filename extraction, and its private
asset bytes and metadata. CacheStorage is optional; browsers without it fetch directly. Failures opening,
matching, or reading the cache fall back to the network. Failed cache writes still return the downloaded bytes;
network and response-body failures remain asset-loading errors.

Configure assets in project source:

```text
; @config urlAssets.sound.url https://example.com/sample.pcm
; @config urlAssets.sound.memory player:buffer
; @config urlAssets.sound.memories.preview preview:buffer
```

Asset IDs, configuration, and destinations belong to the project group containing the directive (the root
if it is outside a group). Directives on a group declaration belong to that group, just like its child blocks.
Different groups may reuse the same asset ID and memory names independently. A bare memory name inside a
module refers to that module; `module:memory` resolves relative to the owning group, including child group
exposures. An explicit canonical module path can also address a named module.

Use `urlAssets.baseUrl` with per-asset `path` values to share a URL prefix:

```text
; @config urlAssets.baseUrl https://example.com/samples/
; @config urlAssets.sound.path drums/kick.pcm
; @config urlAssets.sound.memory player:buffer
; @config urlAssets.preview.url https://other.example.com/preview.pcm
; @config urlAssets.preview.memory preview:buffer
```

This loads `sound` from `https://example.com/samples/drums/kick.pcm`. The base and path are joined with one slash
at their boundary; a leading slash in `path` still keeps the base prefix. Without `baseUrl`, `path` is used directly
and may be relative to the editor page. A configured `url` takes precedence over `path` and is used unchanged.
Each group has its own `baseUrl`; it is not inherited from the parent. Changing or removing it updates path-based
downloads in that group through the same lifecycle as editing an asset URL.

Distinct URLs fetch concurrently. Each configured asset keeps one source record and its memory destinations,
including exposed project memory aliases. Configuration edits retain unchanged assets, their pending downloads,
and their loading indicators. Editing one URL replaces only that asset; editing memory destinations copies the
retained bytes into new targets without fetching again. Assets sharing a URL across any scope reuse the same downloaded source or
pending fetch, including assets added during editing. A completed source publishes its size constants and copies
into available targets immediately, independently of other downloads. Copies respect the target's allocated byte
length. Resolved destination ranges are shared across downloads until the accepted compiler result or configured
destination set changes. When the compiler publishes a result, the plugin reloads all retained assets if the project
was replaced, memory was recreated, or any configured destination's resolved address, capacity, or availability changed.
Reopening a project restores its assets after the new project's compilation is accepted, even when memory is reused;
unchanged downloaded sources need not be fetched again. Ordinary recompilations leave the current contents of already
populated buffers alone, including runtime changes or writes to declaration defaults. Each downloading asset
contributes ID `asset:<groupPath>/<id>` and message `Loading <groupPath>/<id>...` (without a group prefix at the root).
Downloaded bytes mark it done; fetch errors mark it failed, even before runtime memory exists. Memory copying and
recompilation do not re-add indicators. Removing an asset or changing its URL cancels its pending indicator; disposal
cancels all pending indicators. New downloads replace the same ID. The loading-indicators plugin owns presentation
and private visibility. Binary loading does not open a dialog or block input.
Fetch failures are logged and excluded from the completed asset set.

Each pending URL has one shared cancellation handle. Downloads are aborted when no configured asset needs that
URL, and all pending downloads are aborted on disposal. Removing one asset keeps a shared download running for
the remaining assets. Cancellation does not log a download failure or mark a replacement download failed.

The plugin contributes `ASSET_<ID>_SIZE` constants and filename comments through the generic
`state.envConstantContributions` map, in the `env` of the asset's own scope. Modules and functions in that
scope use `use env` for asset sizes. To also access root runtime constants in a group, explicitly pass the parent
environment under an alias (for example `pass env outerEnv`) and use `use outerEnv`.
Asset sizes reflect the fetched file's complete length, even when the memory copy is truncated. Runtime payloads
stay private and are not serialized into project/session models; the source config is retained.

Installing the plugin registers its group-scoped `urlAssets` config schema. Omitting it leaves fetching, indicators, and asset constants
inactive. Disposal unsubscribes listeners, removes owned schema/constants, cancels pending indicators, releases retained bytes, and
ignores in-flight results from the disposed installation. Download results apply only to assets still configured with that URL.
