# URL Loader Plugin

- Own `@load` declarations, shared URL downloads, cache access and the read-only config provider.
  Do not depend on config schemas, compiler metadata, runtime memory or binary consumer plugins.
- Share concurrent fetches by URL. Treat cache failure as recoverable. Cancel unneeded fetches
  and ignore stale results after source changes or disposal.
- Track downloads as loading operations.
