# Editor Plugin Testing

Use the private `@8f4e/editor-plugin-testing` package as a development dependency for Vitest suites that need real
editor state, events, layout, or render registrations without starting the editor's browser frame loop. Use
`@8f4e/editor-state-testing` separately for tests that only need data fixtures. The headless services register
the same font and palette configuration as a mounted editor before any plugin or project loads.

```ts
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing';

const fixture = await setupCompiledBlockTest(
	['module audio', 'float level 0.5', '; @meter &level', 'moduleEnd'],
	{ blockName: 'audio', plugin: meterPlugin }
);
fixture.render();
expect(fixture.draw.drawFill).toHaveBeenCalled();
```

The fixture accepts source text or lines, either bare entry blocks or a complete `8f4e/v1` project. It compiles
with stack analysis and runs the Wasm memory initializer. The optional plugin is installed before loading the
project. Pass a factory if it needs the compiled program, Wasm instance, memory, or typed memory views, or omit
`plugin` to test without it. `render()` clears
previous draw calls and draws only the requested block without changing project membership. `uninstall()` removes
only the eager plugin; the fixture disposes all remaining services when the Vitest test ends. In concurrent tests,
pass `onTestFinished: context.onTestFinished` from the test context so cleanup belongs to the right test.

Use `createPluginTestHarness()` and, if needed, `compileTestProject()` for tests that need to control when a project
loads, when compiler metadata is published, or when a plugin is installed. `compileTestProject()` returns the
compiled program, instance and memory without publishing them. Pass `{ gridSize: null }` as the second harness
argument to leave the grid pending, and use `dispatchAsync()` for events with awaited listeners. Register `harness.dispose` with
`onTestFinished` or call it in a `finally` block for these lower-level fixtures. Keep plugin dependencies such as
writers and browser adapters local to the suite. For drawer-only tests, import `createDrawContextMock()` and
`createTestMemoryViews()` from `@8f4e/editor-plugin-testing/drawing` without loading the compiler or the headless
services. Real-renderer screenshot tests can use the same fixture's state and render registry while creating and
disposing their own renderer.
