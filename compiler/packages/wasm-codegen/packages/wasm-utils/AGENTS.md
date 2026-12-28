# Wasm Utilities Guidelines

- Keep this package focused on deterministic byte encoding and instruction and section builders. Compiler
  stages supply semantic decisions.
- Colocate encoder unit tests with their source under `src/` (matching `tsconfig.test.json`); leave compiler-level integration coverage with the packages that own it.
