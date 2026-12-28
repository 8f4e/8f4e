# Runtime Directives

Runtime directives are host-interpreted metadata in source comments. Each runtime can choose which directive
handlers it implements; this reference documents those supported by the editor. Editor core owns generic directive
parsing and layout; `@8f4e/editor-default` installs the optional feature plugins documented here.

## Directive Syntax

Runtime directives work in standalone comments and trailing comments on instruction lines:

```txt
; @<directive> <args...>
int gate 0 ; @<directive> <args...>
```

Each source line can contain one runtime directive. Use separate lines for additional directives:

```txt
; @pos 1 2
; @favorite
```

All tokens after the directive name are arguments, including any subsequent `@name` tokens. Every directive supports
both comment positions. Argument rules belong to each feature; declaration-based argument inference is described
where supported, such as `@watch` and `@meter`.
Semicolons inside quoted strings do not start a comment.

Examples:

```txt
; @watch counter
; @stack
; @plot &audioBuffer lengthMemory
; @scope level 30 -1 1
; @button &gate0 0 1
; @config font ibmvga8x16
```

Memory-related arguments use distinct forms:

- `memoryId` - a named memory item used as a value or identifier, written as `name` or `module:name`. Operators and
  indexes are not allowed.
- `memoryAddress` - writable or directly addressed storage, written as `&name` or `&module:name`.
- `pointerSource` - either a pointer memory such as `bufferPointer` or the start address of direct memory such as
  `&buffer`.
- `typedValueSource` - a plain scalar or pointer memory, or an address-of form such as `&buffer` when the directive reads
  from direct memory.
- `memoryExpression` - the extended debugger syntax supported only by `@watch`, including `&`, `*`, `[]`, `0b`, and
  `0x` modifiers.
- `elementCount` - a positive integer, an integer `memoryId`, or `count(memoryId)`.

Runtime directives are not compiler instructions. The compiler ignores them; hosts interpret the directives they support.

When loading a project into the editor, individual runtime directive arguments longer than 64 characters are replaced
with editable `[long:n]` references. This also applies to arguments on directive continuation lines (`; - ...`).
Each argument occurrence gets its own reference, even if its text is identical to another argument.
Newly typed or pasted arguments remain inline until the project is loaded again. Plugins can explicitly create and
update references without exposing their values in the source editor. The editor restores each reference's current
value when saving a project or copying a block. Ordinary comments,
documentation and language strings are unaffected. A reference with no matching value produces an editor diagnostic.

## Group Memory References

On a module block, an unqualified name such as `gain` or `&gain` refers to a declaration in that module.
On a group block, the same syntax refers to an alias exposed by that group. Notes use qualified names such as
`&player:buffer`, even when they are inside a group.

```txt
group audio
expose gain &voice:level
; @slider &gain 0 1 0.01
; @watch gain

entry main
module voice
float level 0.5
moduleEnd
entryEnd
groupEnd
```

The directives on the group block resolve the exposed alias `gain`. From the enclosing project, a directive
can address the alias with `&audio:gain` or watch it with `audio:gain`. Qualified names resolve relative to the
directive's project scope. A path containing `/`, such as `audio/nested:gain`, identifies a canonical path.

Each directive retains its supported argument forms and type requirements. Exposures inherit the backing declaration's
type for controls and runtime access. Group connectors use the same pointer classification as module connectors:
pointers are inputs, and non-pointers are outputs. Aliases allocate no additional memory.

## Supported Directives

### `@mode`

Select the initial editor mode for the whole project. Put exactly one declaration in any project block, including a
block inside a nested group:

```txt
note editor
; @mode edit
noteEnd
```

The argument must be `edit` or `view`. Missing, invalid, or duplicate declarations start the project in view mode;
invalid arguments and duplicates produce runtime-directive diagnostics. The compiler ignores this metadata.

The editor applies the mode once when loading or replacing a project, before announcing that the loaded project is
ready. Later source edits, configuration changes, navigation, and undo/redo do not change the active mode. Loading
another project resolves its own declaration independently. Mode changes do not create edits or history entries.

The directive chooses initial mode independently of installed input plugins. Omitting the keyboard mode-switching
plugin does not prevent the directive from selecting edit mode. `state.editorMode` alone determines whether source editing is allowed. Mode changes and
project replacement preserve host feature flags. There is no host initial-mode
option or editing feature flag.

### `@public`

Mark the block exported by a `.8f4em` module file when it is imported from the editor module library.

```txt
; @public
```

Notes:

- Supported public block types are `function`, `module`, `constants`, and `note`.
- A module file should mark the single block that represents the file's reusable public content.
- The editor removes `@public` from the block source when inserting it into a project.
- This directive is editor metadata only and does not affect compiler output.

### `@config`

Set editor configuration values. Provided by `@8f4e/editor-plugin-config-directive`, installed in the standard
editor compositions before loading the project.

```txt
; @config <path> <value>
```

Supported paths:

- `font` - editor font used for rendering code blocks and UI text. Font changes refresh block layouts and
  preserve the grid point at the center of the viewport.
- `audioRuntime.<field>` / `workerRuntime.<field>` / `testRuntime.<field>` - independently enabled execution runtimes.
- `compiler.functionInlining.enabled` / `compiler.functionInlining.maxExpansionOperations` /
  `compiler.functionInlining.maxCallerGrowth` -
  [compiler inlining settings](../../../plugins-web/compiler/README.md#wasm-optimization).
- `compiler.wasmPruning.enabled` - [Wasm pruning setting](../../../plugins-web/compiler/README.md#wasm-optimization).
- `compiler.memoryGuards.enabled` - [Memory access guards](../../../plugins-web/compiler/README.md#wasm-optimization).
- `color.<path>` - editor base palette color. See [Color Paths](./color-paths.md) for the full list of color paths.
- `export.fileName` - base file name used by editor export actions.
- `bin.<id>` - group-local binary data, embedded as base64 in source or supplied as native bytes by `@loadUrl` or `@loadLocal`.
- `loadUrl.baseUrl` - optional group-local base directory for relative URLs in `@loadUrl`.
- `keyboard.keyCodeMemory` / `keyboard.keyPressedMemory` - memory ids for browser keyboard state.
- `midi.inputs.<id>.port` / `midi.inputs.<id>.callback` - browser MIDI input bindings.
- `textureRuntime.enabled` / `textureRuntime.entry` - opt-in execution once per editor frame, independent of texture display.

Examples:

```txt
; @config font ibmvga8x16
; @config audioRuntime.enabled true
; @config export.fileName samplePlayer
; @config color.ink #cccccc
; @config color.surface #101820
; @config bin.kick AQIDBA==
; @config keyboard.keyCodeMemory keyboard:keyCode
; @config keyboard.keyPressedMemory keyboard:keyPressed
; @config midi.inputs.0.port 0
; @config midi.inputs.0.callback onMidiIn
```

#### Configuration precedence

Configuration is global to the whole project by default, including nested project groups. A feature can opt its
schema into group-local configuration; `bin` is one such feature. Group-local settings resolve independently
in the root and every nested group, without inheriting parent settings. When multiple valid directives set
the same path in its applicable scope, the last one in spatial order wins:

- Blocks are processed from left to right by their grid position, then top to bottom at the same horizontal position.
- Blocks at the same grid position are processed in creation order, so the later-created block wins.
- Directives within a block are processed from top to bottom.
- A project-group block's own directives are processed before its children. Children use the same spatial order in
  their local coordinates, and the entire group subtree is processed before the next sibling block.
- Invalid declarations produce diagnostics and do not replace an earlier valid value. Different paths combine.

Place defaults on the left and customizations on the right. Moving a block past another block can change the
effective configuration as soon as the move completes. Selecting a block or bringing it to the front does not change
precedence. Configuration uses spatial order across block types, even though the saved file groups blocks by type.
Use distinct grid positions for intentional overrides: creation indices are rebuilt when importing `.8f4e` text, so
exact-position ties between different block types can resolve differently after saving and reopening.

Choose a size alias such as `; @config font small` or specify an exact font name. Each alias selects the same
font on every device.

| Alias | Font name |
| --- | --- |
| `tiny` | `x11miscfixed6x10` |
| `small` | `pixelcode6x12` |
| `medium` | `ibmvga8x16` |
| `large` | `terminus12x24bold` |

Supported font names:

- `ibmvga8x16`
- `terminus8x16`
- `terminus8x16bold`
- `x11miscfixed6x10`
- `terminus10x18`
- `kana12x13`
- `terminus12x24`
- `terminus12x24bold`
- `spleen5x8`
- `spleen6x12`
- `spleen8x16`
- `templeos8x8`
- `spleen16x32`
- `olivettithin8x16`
- `startrek25th8x9`
- `dilithiumpixels7x10`
- `departuremono7x14`
- `pixelcode6x12`
- `sergamon8x16`
- `scientifica5x11`
- `tomthumb4x6`
- `kirsch6x16`

All fonts use Code page 437 glyph slots. Enter characters as ordinary Unicode text, including accents, Greek letters,
box drawing, and the graphical CP437 symbols. A character unavailable in the selected font appears blank;
Unicode characters outside CP437 appear as question marks.

### `@watch`

Provided by `@8f4e/editor-plugin-watch`.

Show a runtime debugger value for a memory id.

```txt
; @watch <memoryId>
```

Supported `memoryId` forms:

- `name` - Show the current value.
- `0bname` - Show an integer value in binary.
- `0xname` - Show an integer value in hexadecimal.
- `&name` - Show the start address.
- `end(name)` - Show the exclusive end address.
- `end(*connection)` - Show a fixed reference's target boundary.
- `*name` - Dereference a pointer memory.
- `module:name` - Resolve `name` from another module.
- `name[3]` - Show a specific array element.

These modifiers can be combined when they make sense. For example:

```txt
; @watch 0bcounter
; @watch 0xcounter
; @watch &buffer
; @watch end(pointer)
; @watch *out
; @watch otherModule:value
; @watch buffer[3]
```

For live debugger inspection, `@watch end(*pointer)` follows a mutable pointer whose current value is the start of a
known declaration. Compiler `end(*connection)` expressions require a fixed reference. An inline `end()` watch selects
the current declaration's boundary; inline `end(*)` selects its fixed target or live pointer target.

### `@stack`

Provided by `@8f4e/editor-plugin-stack`.

Show the compiler's `stackAfter` analysis at a source location. A trailing directive shows the stack after the
instruction on the same line. A standalone directive shows the stack after the preceding compiled instruction.

```txt
push 2
push 3 ; @stack
```

The example displays `[2, 3]`. Each stack item uses its statically known scalar value when one is available; otherwise,
it displays the analyzed type: `int`, `float`, `float64`, or `ptr`. Float values use their WebAssembly runtime precision
and display as the shortest decimal that round-trips to the same `f32` value. For example, a stack whose first value is
unknown and whose second value is known to be `3` displays `[int, 3]`. An empty stack displays `[]`.

The standalone form is equivalent:

```txt
push 2
push 3
; @stack
```

Use `@s` as a shorthand alias for `@stack`.

### `@plot`

Provided by `@8f4e/editor-plugin-plot`.

Draw a plot over a typed pointer range. The first argument provides the start pointer and element type metadata. Use a
plain pointer memory or `&buffer` for direct buffer memory. The second argument is always the element count. You can
optionally provide an explicit min/max range override.

```txt
; @plot <pointerSource> <elementCount>
; @plot <pointerSource> <elementCount> <minValue> <maxValue>
```

Range detection:

- float arrays use `-1..1`
- integer arrays use type-derived bounds, matching `@wave`
- lengths can be positive literal counts, integer memory targets, or `count(buffer)`
- if `minValue` and `maxValue` are specified, they override the type-derived defaults

### `@scope`

Provided by `@8f4e/editor-plugin-scope`.

Plot the recent history of a single runtime value, without declaring a buffer in WebAssembly memory.

```txt
; @scope <typedValueSource> <sampleRate>
; @scope <typedValueSource> <sampleRate> <minValue> <maxValue>

float level 0
; @scope level 30 -1 1
```

Like `@meter`, the source can be a scalar memory, a typed pointer whose pointee is read, or `&memory` to read
directly from storage. Qualified memory names and group exposures work as well. The optional range defaults to
the type-derived bounds used by `@plot` and must have a minimum below its maximum.

The sample rate is in samples per second (Hz), up to 250 Hz. Higher rates produce a code error.
Browser timer scheduling is best-effort and may be throttled; use `@plot` over a runtime-managed buffer for precise
or audio-rate sampling.
The editor samples independently of the render loop while the directive is displayed in the current project
level. The history lives in a fixed-capacity JavaScript circular array, with one sample per horizontal pixel.
New samples always enter at the right edge and older samples scroll left, including after the array fills.
Resizing retains the newest samples. No WebAssembly buffer is allocated for the history.

### `@textureUpload` and `@texture`

Declare a source upload once, then display full or cropped views of it:

```txt
; @textureUpload <address> <1bit|mono|rgb|rgba> <width> <height>
; @texture <address> <magnification> <width> <height> [<x> <y>]

; @textureUpload &screen:color rgba 64 64
; @texture &screen:color 4 64 64
; @texture &screen:color 4 32 32 16 16
; @texture &screen:color 2:4 64 64
```

Both addresses are `pointerSource` arguments. `&memory` uses its start byte address; a plain typed pointer reads its
current byte address from runtime memory. Scoped module names, qualified references, and group exposures are supported.
Pointers resolve after the runtime entry executes each frame. Upload declarations may live anywhere in the project,
including unopened groups; matching uses resolved addresses rather than names.

The upload owns the format and full source dimensions. Every view specifies its width and height in source pixels;
the optional `(x, y)` source origin defaults to `(0, 0)`. Views retain the original upload's row stride and reserve
fixed rows and minimum block width immediately, before compiler memory or a matching upload exists. Pointer changes
never resize the containing block. Magnification accepts one positive integer for both axes or
`<horizontal>:<vertical>` factors: `2:4` makes each source pixel 2 pixels wide and 4 pixels tall, while `2:2` and `2`
both give uniform 2× magnification. Reserved rows and block width follow the scaled dimensions.
Dimensions and magnification factors are positive integers; source offsets are nonnegative.
The view rectangle must fit the selected upload, and uploads must fit WASM memory; uploads can span declarations.
Missing or undersized uploads skip drawing while keeping the reserved space unchanged.

Identical upload declarations at one address coalesce. Conflicting formats or dimensions report an editor-console
error and suppress that resource until corrected. Multiple visible views share one upload per address per frame.

| Type | Bytes and channel order |
| --- | --- |
| `1bit` | Packed black/white pixels, MSB first; rows are byte-aligned with `ceil(width / 8)` bytes each |
| `mono` | One unsigned grayscale byte per pixel: black 0 through white 255 |
| `rgb` | Three unsigned bytes per pixel: red, green, blue; fully opaque |
| `rgba` | Four unsigned bytes per pixel: red, green, blue, alpha |

Rows run top to bottom with nearest sampling. One WebGL program handles all formats; views reuse the uploaded
texture, including crops starting inside a packed byte. Images follow their blocks and viewport in the overlay above
editor content; overlapping blocks do not occlude them. Uploads without visible views release their GPU storage.

Both editor compositions lazily install `@8f4e/editor-plugin-texture-runtime` for either directive or raw runtime
configuration. Static memory, audio, or worker runtimes can supply pixels with entry execution disabled. To execute
an entry once per frame, configure `textureRuntime.enabled` and `textureRuntime.entry` under Runtime plugins.

### `@bars`

Provided by `@8f4e/editor-plugin-bars`.

Draw vertical bars over a typed pointer range. It uses the same pointer, element-count, and optional range arguments as
`@plot`.

```txt
; @bars <pointerSource> <elementCount>
; @bars <pointerSource> <elementCount> <minValue> <maxValue>
```

### `@meter`

Provided by `@8f4e/editor-plugin-meter`.

Render a horizontal level meter from a typed scalar value. The first argument is the typed value source to read. You can
optionally provide an explicit min/max range override.

```txt
; @meter <typedValueSource>
; @meter <typedValueSource> <minValue> <maxValue>
```

Notes:

- plain scalar memories are supported directly
- plain typed pointer memories read from their current pointee address
- `&memory` reads directly from the addressed memory item
- red still starts at a fixed 90% of the configured range

### `@wave`

Provided by `@8f4e/editor-plugin-wave`, which also provides `@wave2` and `@wave4` and is included in
`@8f4e/editor-default`. Hosts composing the gallery editor must include this plugin to enable these directives.

Draw a waveform over a typed absolute pointer range. The first argument provides the start pointer and element size metadata, the second argument is the element count, and the optional third argument is an absolute pointer in the same address space.

```txt
; @wave <pointerSource> <elementCount> [absolutePointerSource]
```

### `@wave2`

Same as `@wave`, but rendered at double height.

```txt
; @wave2 <pointerSource> <elementCount> [absolutePointerSource]
```

### `@wave4`

Same as `@wave`, but rendered at quadruple height.

```txt
; @wave4 <pointerSource> <elementCount> [absolutePointerSource]
```

### `@slider`

Render a slider that writes to a memory address. Provided by `@8f4e/editor-plugin-slider`, included in the default editor.

```txt
; @slider <memoryAddress> [min] [max] [step]
; @slider &gain 0 1 0.01
```

If provided, `min`, `max`, and `step` must be finite decimal numbers, and `step` must be greater than zero.
In view or edit mode, click or drag a slider or use Up or Down to focus it, then use Left or Right to adjust its live value.
Up, Down, or Escape returns focus to source navigation. Without an explicit step, keyboard movement uses one for
integer targets or one percent of the range for floating-point targets.

In edit mode, use **Save slider values to code** in the block context menu to save current runtime values as declaration
defaults. References to other modules or group aliases update the original backing declarations, including declarations
inside nested groups. The public exposure lines remain unchanged.

### `@hex`

View live bytes or binary config values in a hex editor. Provided by
`@8f4e/editor-plugin-hex-editor`, included in the default editor.

```txt
; @config bin.kick SGVsbG8h
; @hex bin.kick
; @hex &buffer 16 12
; @hex &player:buffer
```

Use `&buffer` in the module that declares it or on the group block that exposes it. Notes use qualified addresses
such as `&player:buffer` or `&audio:gain`.
The range covers the declared elements and excludes alignment padding. An address of a pointer variable shows the
pointer's own storage. A config path shows data from any binary-typed config value, including the group-local
`bin` namespace registered by the separate bin-config plugin.

Use `@hex target [width [height]]` to set the number of bytes per row and visible rows. Width accepts 1 to 64 columns
and defaults to 4. Height accepts 4 to 64 rows and defaults to 8. Below the directive, the widget places relative
hexadecimal offsets, hex bytes, and an ASCII preview at the left. The scrollbar sits at the right edge of the code
block. Click its up or down button to scroll one row. Focus a byte and navigate with the arrow keys. In edit mode,
type two hexadecimal digits to overwrite the byte and advance. Escape returns focus to source. Memory edits affect
the running program. The config provider controls how config edits persist, and the `@config` provider writes them
back to project source. Multiple widgets can view the same data with independent selection and scrolling.

### `@bind`

Copy a resolved binary config value into an allocated runtime memory range. Provided by
`@8f4e/editor-plugin-config-to-memory-binder`, independently of the schema that defines the config path or any hex editor.

```txt
; @bind bin.kick &buffer
; @bind bin.kick &player:buffer
```

An unqualified target names a declaration in the module or an alias on the group block. Notes use qualified targets.
Group-local config resolves in the owning group. Copies are limited to the destination's allocation. A value change
updates its bindings. Memory recreation, project replacement, or a changed memory layout reapplies the bindings.
Ordinary recompilations and runtime memory writes do not trigger another copy.
While a declared binary value is pending, the binding leaves memory untouched. When the bytes
arrive, it copies them into the current allocation and reapplies them if the layout changes.

### `@crossfade`

Provided by `@8f4e/editor-plugin-crossfade`.

Render a center-origin crossfade control that writes to two float memory addresses. The left address is driven when the
knob moves left, and the right address is driven when the knob moves right.

```txt
; @crossfade <leftFloatAddress> <rightFloatAddress>
; @crossfade &dry &wet
```

Notes:

- both arguments must be memory addresses such as `&dry` and `&wet`
- both bound memories must resolve to float32 scalars
- the written range is fixed to `0..1` on each side

### `@button`

Provided by `@8f4e/editor-plugin-button`, which is included in `@8f4e/editor-default`. Hosts composing the minimal
editor must include this plugin to enable the directive.

Render a momentary button that writes its on value when pressed and its off value when released.

```txt
; @button <memoryAddress> [offValue] [onValue]
```

Defaults:

- `offValue`: `0`
- `onValue`: `1`

### `@switch`

Provided by `@8f4e/editor-plugin-switch`, which is included in `@8f4e/editor-default`. Hosts composing the minimal
editor must include this plugin to enable the directive.

Render a toggle switch that reads and writes a memory address.

```txt
; @switch <memoryAddress> [offValue] [onValue]
```

Defaults:

- `offValue`: `0`
- `onValue`: `1`

### `@piano`

Render a piano keyboard control. Provided by `@8f4e/editor-plugin-piano`, included in the default editor.

```txt
; @piano <pressedKeysListAddress> <pressedKeyCountAddress> [startingMidiNote]
```

Notes:

- Both memory arguments are addresses because piano clicks update the pressed-key array and count directly in runtime
  memory, like sliders. Clicks leave source code and declaration defaults unchanged; note highlights reflect runtime memory.
- Use **Save piano values to code** in the block context menu to save the current notes and count into their
  backing declarations. This preserves array sizes and inline comments, including when aliases target different modules.
- `pressedKeysListAddress` must identify an `int[]` array of MIDI note numbers (32-bit integers).
- `pressedKeyCountAddress` must identify a single `int` count. Other backing types, including `float[]` and `float64[]`
  notes, do not create an interactive keyboard or a save action.
- `startingMidiNote` defaults to `0`.
- `startingMidiNote` must be a non-negative integer.
- Every other note label has a shaded background using the theme's highlighted code line color, starting with the second
  key. All note labels use the theme's code text color.

### Keyboard Memory Config

Keyboard memory targets are configured through `@config`.

```txt
; @config keyboard.keyCodeMemory <moduleId>:<memoryId>
; @config keyboard.keyPressedMemory <moduleId>:<memoryId>
```

Notes:

- The keyboard memory plugin is activated by `@config keyboard...`.
- `keyboard.keyCodeMemory` receives the latest USB HID usage id.
- `keyboard.keyPressedMemory` receives `1` while a tracked key is pressed and `0` when all tracked keys are released or the window blurs.
- Values may use local memory ids inside a module block, or module-qualified memory ids such as `keyboard:keyCode` from any block.
- The plugin runs on the main thread and writes integer values into shared WebAssembly memory.
- Targets must resolve to non-pointer integer declarations (`int`, `int[]`, `int32[]`, `int16[]`, `int16u[]`, `int8[]`, `int8u[]`); writes update only the first declared element using its storage width, and floating-point or pointer targets are ignored.

### MIDI Input Config

MIDI input bindings are configured through `@config`.

```txt
; @config midi.inputs.<id>.port <port>
; @config midi.inputs.<id>.callback <callbackExportName>
```

Notes:

- The MIDI plugin is activated by `@config midi...` and publishes available ports in `state.info.midi`.
- `<id>` is a binding identifier such as `0`, `1`, etc.
- `<port>` is the numeric input index in `state.info.midi`.
- MIDI entries use keys `0`, `1`, etc.; only entries marked `(in)` can be used as input ports.
- Indexes are stable while the MIDI plugin is active; disconnected port indexes are not reused until the plugin is restarted.
- `<callbackExportName>` must be a callable WebAssembly export created with `#export`.
- The callback receives three integer arguments: `status`, `data1`, and `data2`.
- MIDI messages with fewer than three bytes pass missing bytes as `0`.
- Multiple bindings can bind the same input port to different callbacks.
- The same callback export can be bound to multiple input ports.
- The MIDI plugin runs on the main thread and calls exported functions against the shared WebAssembly memory.

Example:

```txt
; @config midi.inputs.0.port 0
; @config midi.inputs.0.callback onMidiIn
; @config midi.inputs.1.port 0
; @config midi.inputs.1.callback onPitchBend
```

### `@tab`

Define a visual tab stop for literal tab characters within the code block.

```txt
; @tab <position1> <position2> ...
```

Notes:

- Each position must be a positive integer visual column.
- One `@tab` directive defines the full active stop list at that point in the block.
- If another valid `@tab` directive appears later, it replaces the active stop list from that line onward.
- A tab advances to the first declared stop strictly greater than the current visual column.
- The minimum tab advance is `1`.
- If no later declared stop exists, the tab falls back to advance `1`.
- Tabs remain literal `\t` characters in source code; the extra spacing is editor-rendered only.

Example:

```txt
module main
; @tab 4 8
int foo
int\tbar
; @tab 12 34 54
\tbaz
moduleEnd
```

### `@loadUrl`

`@8f4e/editor-plugin-url-loader`, included by the default and gallery editors, downloads a URL and provides its
contents as a read-only native byte array. The destination path must be accepted by an installed binary config schema.

```txt
; @loadUrl <configPath> <url> [browse]
; @loadUrl bin.kick https://example.com/samples/drums/kick.pcm
```

Several loads can share a directory declared with the loader's configuration schema:

```txt
; @config loadUrl.baseUrl https://example.com/samples
; @loadUrl bin.kick drums/kick.pcm
; @loadUrl bin.snare drums/snare.pcm
```

The base directory is local to the root or group that declares it; nested groups do not inherit it.
Both `https://example.com/samples` and `https://example.com/samples/` resolve the kick URL to
`https://example.com/samples/drums/kick.pcm`. Relative base directories resolve against the browser page's
base URL. With no configured base, relative loads also resolve against the browser page. Root-relative
paths begin at the configured base's origin (or the page's origin without a base). Absolute URLs are independent
of the configured base. Standard URL resolution applies to dot segments such as `../`.

Add `browse` after an HTTP or HTTPS URL to show an inline file picker. A file URL loads that file
and lists its containing directory. A directory URL ending in `/` starts with no file selected.

```txt
; @loadUrl bin.kick https://example.com/samples/ browse
```

Serve an `index.uri` file in the directory as `text/uri-list` with one absolute HTTP or HTTPS file URL per line.
The picker skips blank lines and lines beginning with `#`. It displays each file's decoded filename and accepts
files from other directories or origins.

```txt
# Drum samples
https://example.com/samples/drums/kick.pcm
https://example.com/samples/drums/snare.pcm
```

An index that returns HTTP 404 or 410 yields an empty list. When the list overflows, click the scrollbar's up
or down button to scroll one file at a time. The index and files must allow cross-origin requests when hosted
on a different origin from the editor.

In edit mode, choosing a file updates the URL in project source as an undoable edit and keeps `browse`. The
editor loads the selected file and uses the `index.uri` from its containing directory. If the file is under
the configured `loadUrl.baseUrl`, the editor writes the URL relative to that base.

```txt
; @loadUrl bin.kick https://example.com/samples/drums/kick.pcm browse
```

The loader downloads each active file URL, sharing requests and CacheStorage lookups by the resolved URL.
Changing the base updates relative loads and cancels requests no longer referenced; unchanged URLs retain their downloads.
The downloaded data is not embedded in serialized
project source. Normal config scope and precedence apply; a `@hex` widget can view the value but not edit it.
No memory binding or size constant is created implicitly.

### `@loadLocal`

The default editor's [local file loader](../../../plugins-web/local-file-loader/README.md) supplies
raw file bytes to a binary config path. The first path segment names a folder you connect for the
current project. The rest of the path is relative to that folder.

```txt
; @loadLocal <configPath> <alias/path> [browse]
; @loadLocal bin.kick drums/kicks/Kick%2001.pcm
; @loadLocal bin.snare drums/ browse
```

Choose **Connect drums** to select a folder with read access. Reloading the same editor session
restores the connection. Choose **Reconnect drums** if the browser asks for permission again.
Opening another project requires its own connection.

With `browse`, a trailing slash opens a folder without selecting a file. A file path opens its
containing folder and loads the file. The picker lists subfolders and all files. Use `..` to move
up to the linked root. In edit mode, choosing a file updates the path as an undoable edit.
The editor displays the original filenames and saves spaces as `%20` and percent signs as `%25`.

### `@size`

`@8f4e/editor-plugin-config-size` generates a compiler constant from the byte length of resolved binary data,
independently of its source or any memory destination.

```txt
; @size <configPath> <constantName>
; @size bin.kick KICK_SIZE
```

The constant appears in the owning group’s generated `env` block. A pending binary declaration contributes
zero until its bytes arrive. An unknown path or a non-binary value produces a diagnostic. The editor can
compile and run with a zero size while the file loads. The constant changes only when its decoded size
changes. Use `use env` in the consuming module. To import the parent environment under
a separate name, use `pass env outerEnv` on the group and `use outerEnv` in the consuming block.

For an externally loaded sample, the directives can be combined without coupling their implementations:

```txt
; @loadUrl bin.kick https://example.com/kick.pcm
; @size bin.kick KICK_SIZE
; @bind bin.kick &player:buffer
```

The `player` module can now declare `int8[] buffer KICK_SIZE`. Repeat `@bind` to populate additional
destinations if needed.

### `@favorite`

`@8f4e/editor-plugin-favorites` marks code blocks for quick navigation. The default editor includes it; the minimal
editor omits it. Core parses the directive as source metadata without providing favorite behavior.

```txt
; @favorite
```

When a code block contains this directive, it appears in the "Jump to..." submenu of the main context menu (right-click on empty space). Selecting a favorite from the submenu will jump to and center the viewport on that code block.

Use this to bookmark important modules, functions, or other blocks in large projects for faster navigation.

### `@home`

Mark a code block as the home block for initial viewport placement. This directive is provided by the
[`@8f4e/editor-plugin-home`](../../../plugins/home/README.md) plugin, installed by the default, gallery, and landing
editor compositions.

```txt
; @home [center|left|right|top|bottom]
```

When a project loads, the viewport moves to the first code block containing a valid `@home` directive. If no code block contains a valid `@home`, the viewport defaults to position `(0,0)`.

**Behavior:**

- **Project Load**: On load or the first visit to a project group, the viewport moves to the first block with a valid `@home` (determined by code block order). Remembered group positions take precedence on subsequent visits.
- **Multiple @home**: Additional declarations in the same project level receive a source error, including repeats within one block. Raising blocks does not change which declarations receive errors. Navigation still uses the first block with a valid `@home` (by project order), and its last valid alignment. Each project group may declare its own home.
- **No @home**: If no blocks have a valid `@home`, viewport defaults to `(0,0)`.
- **Alignment**: Optional alignment hints are: `center` (default), `left`, `right`, `top`, or `bottom`.
- **During Editing**: Use the "Go @home" main menu action (right-click on empty space) to return the viewport to the home block at any time using the same alignment rule.

**Format:**
The canonical formats are:

- `; @home`
- `; @home top`
- `; @home bottom`
- `; @home left`
- `; @home right`
- `; @home center`

Example:

```txt
module mainOscillator
; @home top
; @pos 50 30
output out 1
moduleEnd
```

**Important:**

- Use `@home` to define the starting view for your project.
- Declare at most one `@home` per project level.

### `@hide`

Hide everything after the directive line while the block is not selected.

```txt
; @hide
```

Notes:

- Everything after the `@hide` line is hidden while the block is unselected.
- Selecting the block expands the full source again for editing.
- Directives with arguments are ignored.
- If multiple valid `@hide` directives exist, the first one wins.
- The directive must appear on or after the last connector declaration in its block. A misplaced directive is
  reported and the block stays unfolded.
- Works with all block types (modules, functions, configs, constants, notes).

### `@pos`

Define the grid position of a code block in the editor.

```txt
; @pos <gridX> <gridY>
```

This directive stores the position of a code block within the project.

**Rules:**

- `gridX` and `gridY` must be strict integers (floats are rejected)
- Negative values are allowed
- Multiple `@pos` directives in one block are treated as invalid
- Malformed values (non-integers) are treated as invalid

**Behavior:**

- **Project Load**: Position is parsed from `@pos` directive. Missing or invalid directive defaults to `(0,0)`
- **Code Edit**: Valid `@pos` edits immediately update the block's grid coordinates and position before config
  precedence is resolved. Missing, incomplete, or invalid directives leave the block at its last valid position,
  including updates through the editing API and same-project history restoration. Newly inserted blocks without a
  valid position start at `(0,0)`.
- **Dragging**: When you drag a block, `@pos` is automatically updated when the drag ends (not during the drag)
- **Creation**: New blocks automatically get a canonical `@pos` directive based on creation location
- **Paste**: Pasted blocks automatically get `@pos` directives with adjusted positions

**Format:**
The canonical format is exactly: `; @pos ${gridX} ${gridY}`

Example:

```txt
module oscillator
; @pos 10 20
; @favorite
output out 1
moduleEnd
```

**Important:**

- The `@pos` directive is the source of truth for a block's position in the project grid
- During drag, `@pos` updates only on drag end (not during the drag)

### `@group`

Assign a code block to a named group for coordinated movement.
Provided by `@8f4e/editor-plugin-grouping`, included in the default editor.

```txt
; @group <groupName> [nonstick]
```

When a code block contains this directive, it can be moved together with other blocks sharing the same group name:

- **Default behavior (without `nonstick`)**: All blocks in the group move together when you drag any member. Hold `Alt/Option` to override and drag only the selected block (single-block drag)
- **With `nonstick` keyword**: Drag only the selected block by default (single-block drag). Hold `Alt/Option` to override and drag all blocks in the group together (group drag)

This is useful for keeping related modules, functions, or other blocks positioned relative to each other.

Examples:

```txt
; @group audio-chain
; @group visualizers nonstick
; @group utilities
```

**Menu Actions:**

When a code block belongs to a group, the context menu provides these actions:

- **Make Group Nonstick**: Adds the `nonstick` keyword to all blocks in the group, making them drag individually by default
- **Make Group Sticky**: Removes the `nonstick` keyword from all blocks in the group, returning to default group-drag behavior
- **Delete group**: Deletes all code blocks in the group immediately without confirmation (use with caution)
- **Copy group**: Copies all blocks in the group to clipboard as a multi-block JSON array (see Clipboard Behavior below)
- **Remove from group**: Removes the `@group` directive from the selected block only
- **Ungroup "<groupName>"**: Removes the `@group` directive from all blocks in the group

Notes:

- Group names are case-sensitive.
- Group names can contain letters, numbers, hyphens, and underscores.
- Group names should not contain spaces (the first token after @group is used as the group name).
- The `nonstick` keyword must be exactly `nonstick` (lowercase) to be recognized.
- By default, all blocks in a group move together when dragging. Use Alt/Option to override and drag a single block.
- Nonstick groups drag individually by default. Use Alt/Option to override and drag all blocks together.
- Ungrouped blocks are unaffected and always use single-block drag behavior.

## Clipboard Behavior

The editor supports two clipboard formats for copying and pasting code blocks:

### Single-Block Copy/Paste

When you copy a single code block (using "Copy module/function" in the context menu), it is copied to the clipboard as plain text with newline-separated code lines.

**Example:**

```txt
module oscillator
output out 1
moduleEnd
```

Pasting plain text creates a single new code block at the paste location.

### Multi-Block Copy/Paste (Groups)

When you copy a group (using "Copy group" in the context menu), all blocks in the group are copied to the clipboard as a JSON array.

**Format:**

```json
[
	{
		"code": ["module foo", "; @pos 5 10", "moduleEnd"],
		"gridCoordinates": { "x": 0, "y": 0 }
	},
	{
		"code": ["module bar", "; @pos 17 14", "moduleEnd"],
		"gridCoordinates": { "x": 12, "y": 4 }
	}
]
```

**Rules:**

- `gridCoordinates` are **relative offsets** used only for paste positioning (not for project storage)
- Coordinates are relative to the copied anchor block (the selected block becomes `{x: 0, y: 0}`)
- When pasted, final position = paste location + relative offset, then `@pos` is updated in code
- Blocks are ordered by their creation index for deterministic ordering
- No envelope metadata (`type`, `version`, etc.) is added to the payload

**Note:** The clipboard format uses `gridCoordinates` for paste mechanics only. Saved projects store position in the `@pos` directive, not as a separate field.

**Paste Behavior:**

- The editor automatically detects whether clipboard content is a multi-block array or plain text
- A valid multi-block array must have at least 2 items with the required shape
- Pasted blocks are placed relative to the paste location (anchor position)
- Module/function names are automatically incremented to avoid collisions

**Group Name Collision Handling:**

The grouping plugin automatically renames pasted `@group` names to avoid collisions with existing visual groups:

- If a group name ends with a number, that number is incremented: `audio1` → `audio2`
- If a group name doesn't end with a number, `1` is appended: `audio` → `audio1`
- The rename process repeats until a unique name is found
- All blocks with the same original group name get the same new group name

**Examples:**

- Paste `audio` when `audio` exists → becomes `audio1`
- Paste `audio1` when `audio` and `audio1` exist → becomes `audio2`
- Paste `bass09` when `bass09` and `bass10` exist → becomes `bass11`

**Fallback Behavior:**

Invalid clipboard content falls back to single-block paste behavior:

- Non-JSON text
- JSON that isn't an array
- Arrays with fewer than 2 items
- Arrays with items missing required fields (`code`, `gridCoordinates`)
- Arrays with items containing invalid data types

## Notes

- Directive parsing should be strict: plain comments like `; note` are not directives.
- Unknown directives should be ignored by editor sub-parsers unless explicitly supported by that feature.

### Export file name

Set the base file name used by editor export actions.

```txt
; @config export.fileName <value>
```

- `value` must be a non-empty single token (for example `samplePlayer` or `demo.wasm`)
- The editor strips `.wasm` and `.8f4e` suffixes before appending the export format extension

**Example**:

```txt
; @config export.fileName samplePlayer
```

### Runtime plugins

Audio, worker, test, and texture runtimes are independently enabled plugins:

```txt
; @config audioRuntime.enabled true
; @config audioRuntime.sampleRateConstantName SAMPLE_RATE
; @config audioRuntime.sampleRate 48000
; @config audioRuntime.entry main
; @config audioRuntime.audioOutBufferLAddress audioout:buffer
; @config workerRuntime.enabled true
; @config workerRuntime.sampleRateConstantName CONTROL_RATE
; @config workerRuntime.sampleRate 50
; @config workerRuntime.entry controls
; @config testRuntime.enabled true
; @config textureRuntime.enabled true
```

The audio, worker, and texture entries default to `main`. The audio runtime calls its entry once per buffer.
Each runtime's `enabled` default is false.
Audio and worker runtimes contribute a sample-rate constant named `SAMPLE_RATE` by default; use their
`sampleRateConstantName` settings
when running them together. Audio also contributes `AUDIO_BUFFER_SIZE`, configurable through
`audioRuntime.bufferSizeConstantName`. Info namespaces are fixed: `audioRuntime`, `workerRuntime`, and `testRuntime`.
The default and gallery editors automatically import these plugins when their configuration roots appear, including
after editing. Runtime signals are checked across the complete project tree, including unopened groups, using cached
parsed directives. Each plugin stays installed until editor disposal and owns its schema and cleanup.

#### Texture runtime

`@8f4e/editor-plugin-texture-runtime` executes a WebAssembly entry once per editor frame when explicitly enabled:

```txt
; @config textureRuntime.enabled true
; @config textureRuntime.entry renderFrame
```

The entry defaults to `main` and runs once regardless of the number or visibility of `@texture` directives. It uses
the compiler's shared memory and does not reinitialize defaults. The runtime only configures execution; upload
declarations specify source addresses, formats, and dimensions, while views specify magnification and optional crops. Disabling execution leaves
framebuffer display active. Both editor compositions load the plugin for raw `textureRuntime` configuration, `@textureUpload`, or `@texture`.
