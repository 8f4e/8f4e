# Audio Runtime Plugin

`@8f4e/editor-plugin-audio-runtime` is an ordinary editor plugin. Load it when the project contains
`@config audioRuntime` settings. Enable execution with:

```text
; @config audioRuntime.enabled true
```

The plugin registers its schema on setup and initializes from current configuration and compiler artifacts. It can
run alongside other runtimes, sharing the compiler's memory. Disabling it stops its own execution. A loaded plugin
stays installed until editor disposal. For lazy installation, match cached raw configuration with project scope
so configuration added during editing or inside unopened groups can trigger loading.

The runtime calls the `main` export once per audio buffer at a default sample rate of 48000 Hz.
Use `audioRuntime.entry` to select another export, such as `buffer` in a project that defines that entry.
Use `audioRuntime.sampleRate` to set the sample rate.
The plugin contributes `SAMPLE_RATE` by default. Set `audioRuntime.sampleRateConstantName` to choose its name:

```text
; @config audioRuntime.sampleRateConstantName AUDIO_RATE
```

Concurrent runtimes should use distinct constant names. Contributions are ordinary source in the root `constants env`;
the compiler handles conflicting declarations. Statistics are published under the fixed `info.audioRuntime` namespace.

Audio also contributes `AUDIO_BUFFER_SIZE` (128); configure its name with `audioRuntime.bufferSizeConstantName`.
Output/input buffers use `audioOutBufferLAddress`, `audioOutBufferRAddress`, and `audioInBufferLAddress` under
`audioRuntime`. The host supplies compiler getters and an optional shared AudioContext. A borrowed context is never
closed. The plugin imports the worklet URL from its nested [`@8f4e/runtime-audio-worklet`](packages/runtime-audio-worklet/README.md)
execution package using
Vite's `?url` asset handling. It owns browser API use, audio and microphone permissions, and resource cleanup.

Validate with `npx nx run @8f4e/editor-plugin-audio-runtime:build|test|typecheck`.

## Loading indicators

Worklet-module loading contributes ID `audio-worklet` and message `Loading audio worklet...`; WASM startup
contributes ID `audio-runtime` and message `Starting audio runtime...`. Matching initialization acknowledgments/errors settle
their result. Request IDs reject superseded replies. Replacement, disable, and teardown cancel pending work;
results remain in state independently of presentation. Audio permission dialogs and microphone prompts are excluded.
