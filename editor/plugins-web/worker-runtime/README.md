# Worker Runtime Plugin

`@8f4e/editor-plugin-worker-runtime` is an ordinary editor plugin. Load it when the project contains
`@config workerRuntime` settings. Enable execution with:

```text
; @config workerRuntime.enabled true
```

The plugin registers its schema on setup and initializes from current configuration and compiler artifacts. It can
run alongside other runtimes, sharing the compiler's memory. Disabling it stops its own execution. A loaded plugin
stays installed until editor disposal. For lazy installation, match cached raw configuration with project scope
so configuration added during editing or inside unopened groups can trigger loading.

Configure `workerRuntime.entry` and `workerRuntime.sampleRate` to select the exported entry and its rate.
The defaults are `main` and `50` respectively.
The plugin contributes `SAMPLE_RATE` by default. Set `workerRuntime.sampleRateConstantName` to choose its name:

```text
; @config workerRuntime.sampleRateConstantName CONTROL_RATE
```

Concurrent runtimes should use distinct constant names. Contributions are ordinary source in the root `constants env`;
the compiler handles conflicting declarations. Statistics are published under the fixed `info.workerRuntime` namespace.

The host supplies current compiler memory and bytecode getters. The plugin imports the worker entry from the
nested [`@8f4e/runtime-web-worker`](packages/runtime-web-worker/README.md) execution package using Vite's
`?worker` asset handling and owns its workers.

Validate with `npx nx run @8f4e/editor-plugin-worker-runtime:build|test|typecheck`.

## Loading indicators

Program initialization contributes ID `worker-runtime` and message `Starting worker runtime...` until its matching
initialized/error reply marks it done/failed. Request IDs prevent stale replies from changing newer attempts.
Disable and disposal cancel pending work; results remain in state independently of presentation.
