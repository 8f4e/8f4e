# Binary Assets Plugin

- Own `bin` configuration, asset downloads, cache access, memory population and generated size constants.
  Use live memory from the injected getter. Recopy all retained assets after project replacement, memory recreation,
  or changes to any configured destination's allocation. Use `projectWillReplace` to invalidate the outgoing
  project's destinations before its replacement configuration is published. Wait for the replacement project's
  accepted compile before writing bytes. Copy newly configured sources or destinations separately. Do not recopy
  on content writes to the same allocation, including compiler default updates and runtime writes.
  Share resolved destination ranges across downloads until the accepted compiler result or configured destination
  set changes.
- Share concurrent fetches by URL. Treat cache failure as recoverable and preserve downloaded bytes.
  Cancel unneeded fetches and ignore stale results after configuration changes or disposal.
- Track downloads as loading operations. Memory copies and recompilation leave download status alone.
