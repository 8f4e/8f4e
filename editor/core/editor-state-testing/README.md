# Editor State Testing Package

This package provides framework-agnostic test helpers for packages that consume editor-state data structures.

The fixtures share the viewport factory from `@8f4e/editor-state-viewport` with production state. This keeps
the fixtures independent of the full `@8f4e/editor-state` package, which uses them in its own tests.

## Fixed-origin drawing fixtures

For drawing tests that need a known canvas size with the world origin at the top left, use
`setTestViewportSizeAtOrigin`. It updates the existing viewport in place, preserving its identity and installed grid
dimensions. The dimensions are set before the origin so the viewport center is converted with the new size:

```typescript
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';

setTestViewportSizeAtOrigin(state.viewport, canvas.width, canvas.height);
```

## Shared state fixtures

Use `createMockState` instead of casting a partial literal to `State`. Its defaults are checked against the complete
state contract, including compiler memory plans and exposure tables. Each call creates fresh mutable defaults.
Declare this package as a development dependency of any package importing it in tests.

```typescript
import { createMockCodeBlock, createMockState } from '@8f4e/editor-state-testing';

const blocks = [createMockCodeBlock({ code: ['module voice', 'moduleEnd'] })];
const state = createMockState({
	compiler: { isCompiling: true },
	project: { rootLevel: { path: '', blocks, entries: [] } },
	callbacks: {},
});
```

Nested object overrides preserve unrelated defaults. Arrays, maps, sets, typed arrays, and callbacks replace their
defaults and retain the supplied identity; do not reuse mutable overrides across tests unless that sharing is intentional.
For a root-only or active-only project override, both project references select the same level, with defaults for
omitted level fields. To model a nested project, provide complete root and active levels by reference. The active
level is the same object owned by the containing group, not a copy with the same blocks or path:

```typescript
const nested = [createMockCodeBlock({ name: 'voice', projectPath: 'Audio' })];
const audio = { path: 'Audio', blocks: nested, entries: [] };
const root = { path: '', blocks: [createMockCodeBlock({ name: 'Audio', childLevel: audio })], entries: [] };
const state = createMockState({
	project: { rootLevel: root, activeLevel: audio },
});
```

The generic code-block builder leaves `parsedDirectives` empty. Tests inside editor-state that need parsed source or
directive derivation should use its local [mock editor-state helpers](../editor-state/src/__tests__/helpers/mockEditorState.ts).
Those helpers retain the editor-specific parsing behavior through a small wrapper around the shared block builder.
All generic block defaults and geometry live here, together with their tests. The local helpers also re-export the
shared state, viewport, and event-dispatcher builders. Explicit names and already parsed directives remain caller-owned
overrides.
For a genuinely narrow API, prefer a fixture typed to that API's narrow contract rather than asserting it is a full state.
