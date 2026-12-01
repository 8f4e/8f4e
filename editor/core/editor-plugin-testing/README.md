# Editor Plugin Testing

Use the private `@8f4e/editor-plugin-testing` package as a development dependency for Vitest suites that need real
editor state, events, layout, or render registrations without starting the editor's browser frame loop. Import
`createPluginTestHarness()` from the root entry point for these services without loading the compiler. The headless
services register the same font and palette configuration as a mounted editor before any plugin or project loads.
Use `@8f4e/editor-state-testing` separately for tests that only need data fixtures.

```ts
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';

const fixture = await setupCompiledBlockTest(
	['module audio', 'float level 0.5', '; @meter &level', 'moduleEnd'],
	{ blockName: 'audio', plugin: meterPlugin }
);
fixture.render();
expect(fixture.draw.drawFill).toHaveBeenCalled();
```

The fixture accepts source text or lines, either bare entry blocks or a complete `8f4e/v1` project. It compiles
with stack analysis and runs the Wasm memory initializer. The optional plugin is installed before loading the
project. Pass a factory if it needs the compiled output, memory, or typed views, or omit `plugin` to test without it.
Use `runCycle()` to execute the compiled program. `render()` clears previous draw calls and draws only the requested
block without changing project membership. `uninstall()` removes
only the eager plugin; the fixture disposes all remaining services when the Vitest test ends. In concurrent tests,
pass `onTestFinished: context.onTestFinished` from the test context so cleanup belongs to the right test.

Use `compileTestProject()` from `@8f4e/editor-plugin-testing/compile` when a test needs compiler metadata but no
Wasm instance. Use `compileTestProgram()` from `/program` when a test needs initialized memory but wants to control
when a project loads or a plugin is installed. For recompiling loaded source, `/compile` exposes
`compileCurrentProject(harness.state, options)`, which snapshots the project and revision together and accepts the
normal compiler options. None of these helpers publishes a result. Pass the matching revision to
`harness.publishCompileResult(compiled, inputRevision)` when the test accepts it.

Pass `{ gridSize: null }` as the second harness argument to leave the grid pending, and use `dispatchAsync()` for
events with awaited listeners. Register `harness.dispose` with `onTestFinished` or call it in a `finally` block.
Keep plugin dependencies such as writers and browser adapters local to the suite. For drawer-only tests, import
`createDrawContextMock()` and `createTestMemoryViews()` from `@8f4e/editor-plugin-testing/drawing` without loading
the compiler or the headless services. Real-renderer screenshot tests can use the same fixture's state and render
registry while creating and disposing their own renderer.
