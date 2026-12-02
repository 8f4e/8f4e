# Compiler Worker Guidelines

- Own the worker protocol and compilation dispatch. Keep message types shared at the worker boundary.
- Own live compilation syntax reuse. Keep cached syntax independent of source ownership and semantic resolution;
  retain only successful syntax used by the last successful compilation.
- Return compilation artifacts with `memoryRef` and its `memoryGeneration`. Keep the memory lifecycle and
  incremental patch logic in the worker. Compare memory layouts directly and advance the memory generation
  only when creating shared memory, including across attempts whose result is not accepted. The editor compiler
  plugin owns scheduling and result acceptance.
