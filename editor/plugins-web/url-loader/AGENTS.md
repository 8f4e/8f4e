# URL Loader Plugin

- Own `@loadUrl` declarations, the group-local `loadUrl.baseUrl` config schema, shared URL downloads,
  cache access and the read-only config provider. Do not depend on compiler metadata, runtime memory,
  or binary consumer plugins.
- Share concurrent fetches by URL. Treat cache failure as recoverable. Cancel unneeded fetches
  and ignore stale results after source changes or disposal.
- Track downloads as loading operations.
