# Editor Package

This package is the glue that connects the platform-agnostic editor state machine from
`@8f4e/editor-state` with browser APIs and the `@8f4e/web-ui` renderer. It supplies the event dispatcher,
plugin services, and rendering lifecycle. Browser input is supplied by plugins; core owns the state effects
that consume their events. Other platform renderers can replace web-ui.

## Responsibilities

- Initialize the editor-state store and event dispatcher for the web runtime.
- Make the canvas focusable for installed input plugins.
- Pass the host-supplied renderer to web-ui with state and memory views, and forward resize events.
- Own the single animation-frame loop and pass its timestamp to web-ui.
- Observe the canvas's CSS dimensions and adapt the drawing buffer and editor viewport when its host resizes it.
- Expose state access, memory view updates, rendering lifecycle controls, and state machine callbacks as extension
  points.

`@8f4e/editor-plugin-mouse-input` forwards DOM mouse and wheel input to core events. Pass `captureWheel: false`
to its factory to leave wheel scrolling to the page. The plugin supports fine- and coarse-pointer devices.
`@8f4e/editor-plugin-touch-input` translates touches and adds configurable viewport gestures on coarse-pointer devices.
Panning uses one finger on both axes by default; hosts can restrict the movement axis to preserve native page scrolling.
Core installs no DOM mouse, wheel, touch, or keyboard listeners.

Hosts can pause rendering without releasing memory through `pauseRendering()`. `releaseRenderingResources()` also
releases reloadable GPU textures, dynamic buffers, and the canvas drawing buffer. `resumeRendering()` restores the
resources and applies any canvas resize that happened while they were released.
`renderFrame()` draws immediately, including while the loop is paused. Core supplies a high-resolution timestamp
to web-ui for visual camera transitions and block position effects. The camera and GPU layers use the host's reduced-motion
preference captured when the UI is initialized.

The editor supports view and edit modes. `@8f4e/editor-plugin-selection-animation` supplies the continuously circling
segment around selected code blocks in both modes.
Keyboard navigation, text editing, and mode switching are supplied by independent plugins composed by the host.
Core retains project editing APIs, snapshot capture and restoration, generic mode actions, and shared text/pointer geometry.
The editing plugin owns edit-mode caret movement and drawing. The independent `undo-redo` plugin owns project history.
Core installs no keyboard listeners.

## Plugins

Pass a `plugins` array to initialization. `EditorPlugin` and `EditorPluginContext` are exported by
`@8f4e/editor-core`.

```ts
import initEditor from '@8f4e/editor-core';
import { createMouseInputPlugin } from '@8f4e/editor-plugin-mouse-input';
import { createSwitchPlugin } from '@8f4e/editor-plugin-switch';
import { toggleSkipExecutionPlugin } from '@8f4e/editor-plugin-toggle-skip-execution';
import { Engine } from 'glugglugglug';

const editor = await initEditor(canvas, {
	...options,
	renderer: new Engine(canvas),
	plugins: [
		createMouseInputPlugin({ inputTarget: canvas }),
		toggleSkipExecutionPlugin,
		createSwitchPlugin({ getMemory, writeMemory }),
	],
});
```

The browser compositions supply a Glugglugglug `Engine`; other hosts can supply any `SpriteEngine`. Core owns it
once supplied and passes ownership to web-ui at initialization. The canvas still supplies browser focus and sizing.

A plugin declares an `id` and a synchronous `setup({ store, events, menus, layout, loading, renderRegistry })` function.
Editor-core installs plugins in array order after core state effects, before rendering and initial project loading.
Core first sizes the viewport and loads `options.initialProject` (or an empty project), then dispatches and awaits
`prepareInitialProject` for startup plugins to fetch, parse, or restore project source. This phase must not wait for
rendering or pixel geometry: web-ui starts afterward and loads the font selected by the prepared project's configuration
(or the per-editor default). It installs the atlas and grid; editor-state settles layout and the initial viewport before
core draws the first frame. Core then emits `ready`, which starts optional plugin imports. The mount promise resolves
after this sequence. Setup runs separately for each editor instance; allocate instance data inside setup.
Plugins receive the existing state manager and event dispatcher directly. Store disposal belongs to the editor and
is excluded from the plugin context type. This is a trusted extension interface.

Use [`@8f4e/editor-plugin-testing`](../editor-plugin-testing/README.md) for plugin tests that need real editor
services without a canvas or a frame loop. The harness uses `@8f4e/editor-core/testing` to set up the same event,
state, and render services and configuration schemas as a mounted editor.

Core lifecycle notifications use the `EditorLifecycleEvents` map from `@8f4e/editor-state-types`. Event names infer
their payloads for subscriptions and synchronous/asynchronous dispatch. Required payloads, such as the completed
block list in `codeBlockLayoutsChanged`, cannot be omitted. Plugin action names remain open; annotate a custom
handler's parameter to declare its payload instead of supplying an independent event-payload type argument.

Core dispatches `resolveInitialProjectViewport { level, position }` after settling the destination project level's
source and layout, before committing a viewport for its first visit. Plugins may synchronously replace the request's
pixel `position`, which defaults to the origin. If the requested grid is not ready, core defers resolution until layout
settles. Remembered positions bypass this request.

Setup must return a disposer that releases every resource the plugin creates, including subscriptions, listeners,
contribution registrations, and timers. The host calls these disposers in reverse installation order while the state
and dispatcher remain available. It does not track individual registrations. Setup and cleanup errors propagate.
If setup throws, that plugin must unwind its partial allocations; the host disposes previously completed plugins.
Initialization failures later in startup also dispose installed plugins.

Plugins publish operations with `loading.add({ id, message })`, receiving `done()`, `fail()`, and `cancel()` methods.
The first terminal call records a finish timestamp and retains the result in the unified `state.loadingIndicators`
list. A repeated ID replaces its entry without allowing old handles to update it. State records epoch-millisecond
start/finish times. The loading-indicators plugin draws prepared elapsed-time/status rows and tracks visibility
privately: done results hide after one second, failed/cancelled after five, oldest eligible finish first at 25 ms
intervals. Contributions stay in state independently of presentation; same-ID replacements become visible again.

Keep browser dependencies in plugin factories rather than the shared setup context. A browser host can create
`createScreenshotPlugin({ canvas, renderFrame: () => editor.renderFrame() })` before initializing the editor; the
returned plugin captures those dependencies and uses the regular setup services. The render callback runs from
actions after initialization, once `editor` is available. Each editor receives a plugin bound to its own canvas.

Plugins that sample memory outside the renderer can use `createMemoryViewManager(memoryRef)` to maintain typed views
of the current compiler memory. Call `updateMemoryViews(memoryRef)` when obtaining the live memory handle; it replaces
the views only when the underlying buffer changes.

Register menu items with `menus.registerItem('codeBlockMenu', provider)`. Providers receive the current
`{ state, codeBlock }` when the menu opens, and return a `ContextMenuItem` or `undefined` to omit it. The target block
can differ from the selection. Contributions appear in registration order after built-in group navigation actions. The item uses the
existing event dispatcher through its `action` and `payload`. Registration returns an unregister function.
Log block info is contributed by the `log-block-info` plugin.
Menu items stay raw in `state.contextMenu`: `open`, requested world anchor `x`/`y`, `items`, and `menuStack`.
`@8f4e/editor-plugin-context-menu` owns decorated labels, geometry, and hovered rows privately. Core forwards
`contextMenuPointerMove` and completed `contextMenuPointerDown` events while blocking input below an open menu.
Presentations request `activateContextMenuItem { index, x, y }` with viewport coordinates; core opens a submenu
or applies the command's close behavior and dispatches its action. `closeContextMenu` closes without activation.

Use `menus.registerItem('mainMenu', provider)` for the background menu. Its providers receive `{ state }`, and
contributions appear in registration order after the built-in items. Main-menu contributions are rebuilt when the
menu opens or is revisited, just like block-menu contributions. A divider separates them from built-in items
when both are present.

Register a complete submenu with `menus.registerMenu(id, (state, payload) => items)`. Generators may return an
array or a promise and receive current state whenever the menu opens or is revisited. A row opens it with
`{ title: 'More', submenu: { menu: id, payload: yourData } }`. Only rows with a submenu destination display an arrow;
a command can stay open without one. Core stores the request and supplies Back navigation. Menu IDs identify one
generator per editor; use a distinct ID and call the returned unregister function during disposal.
To open a submenu programmatically, dispatch `openSubMenu` with the same destination.
The built-in block submenu also uses this request shape: `{ menu: 'codeBlockMenu', payload: { codeBlock } }`.

`@8f4e/editor-plugin-block-authoring` supplies New/Delete menu commands and source templates. Generic insertion
and deletion remain available independently of that plugin through `insertCodeBlock(store, { x, y, code })`
and `deleteCodeBlocks(store, blocks)`.

Coordinates are viewport pixels. Core applies entry assignment, grid positioning, and persistence; declaration names remain unchanged.
Newly inserted blocks already carry their source-derived type; core keeps it current as source changes.

Core parses directives when preparing or changing block source and derives core-owned source facts such as
`@hide`, `@pos`, and `@tab`. Layout uses those facts and the current selection to build display rows.
Plugins interpret their own directives using `matchRuntimeDirectives(codeBlock.parsedDirectives, definitions)` from
`@8f4e/editor-state` and keep feature-specific state private. Core updates these records when source changes and retains
unknown directives for plugins installed later. Matching normalizes aliases and preserves source context, including
`isTrailing`; all directives support standalone and trailing comments. Use `parseBlockDirectives(code)` for incoming
source or whole-project snapshot scans such as lazy loading. Live-block consumers reuse cached records.

Use `layout.createContribution()` for a plugin-owned set of block layout requests:

```ts
const contribution = layout.createContribution();
contribution.update(codeBlock, {
	gaps: [{ sourceLineIndex: 2, heightInRows: 8 }],
	minGridWidth: 40,
});
const unsubscribe = layout.subscribe({
	request: ({ codeBlock, state }) => {
		// Derive requests from source/state and the provisional layout.
	},
	settled: ({ codeBlock, state }) => {
		// Derive drawing and hit-test geometry from the final layout.
	},
});
```

Requests are values, independent of directives. Space requests use zero-based source lines and editor rows. Requests
after the same line retain separate gap geometry; minimum widths combine by maximum, in editor columns. Core maps
source lines to display rows and skips hidden lines. Each update replaces this contribution's complete request for that block.
Use `contribution.getGap(codeBlock, requestIndex)` to obtain the calculated `startGridRow` and `heightInRows` for a request
instead of calculating offsets. A newly submitted gap may not appear until the next calculation. Same-line gaps follow contribution
order (default `0`), registration order, and request order; use `layout.createContribution({ order: 1 })` for content
that belongs after ordinary gaps, such as inline diagnostics.
An optional `focusTarget` symbol is an identity owned by the plugin, preserved in the resulting gap even if its
request index changes. Reuse the same handle across layout passes while the widget remains the same. With the
keyboard editing plugin installed, Up and Down visit gaps with a focus target in either editor mode. Plugins choose
when to publish a target; changing mode alone does not clear it. While one
is focused, `codeBlock.focus` has kind `gap` and contains the handle instead of a source caret.
`focusedGapKeyDown` delivers keyboard input to plugins instead
of editing source. The owner matches the handle and explicitly calls `event.leaveFocus('up' | 'down')` to continue
through the layout or `event.leaveFocus()` to return to the source caret. Unhandled keys leave focus unchanged.
Widgets own their caret behavior. The editor retains the previous visual column and recreates the source caret
when leaving the gap. A pointer-driven widget can use `claimGapFocus(store, codeBlock, focusTarget)` from
`@8f4e/editor-state` to acquire focus.
`contribution.remove(codeBlock)` clears one block, and `contribution.dispose()` removes the owner's requests.

`layout.subscribe({ request, settled })` reports visible blocks when positive grid dimensions are available and again
after source, grid size, selection and contribution changes. Either callback may be omitted. Requests may run on
multiple calculation passes; settled callbacks run once per affected block after all requests settle and must not
submit further requests. The method returns an unsubscribe function.
`subscribeToBlockPreparation(store, layout, 'compiler.result', { request, settled })` from `@8f4e/editor-state` is an opt-in
convenience for preparing block-local data from layout and an explicit state selector; data changes prepare the
current view without automatically invalidating its geometry. The optional request callback can return data to be
reused by the settled callback and subsequent selector refreshes. Data-derived requests may explicitly update their
contribution from a separate subscription.
Each block retains `tabStopsByLine`, a readonly table derived from its cached directive records when source changes.
Rows under the same active directive share a readonly stop array. Caret movement, pointer placement, sizing and
presentation reuse those tab stops. Block navigation also uses the settled display model.
Caret movement updates its vertical position using the settled display rows and gaps; it does not refresh layout or
publish `codeBlockLayoutsChanged`. Plugins that follow the caret should subscribe to the selected block or its cursor.
Request subscribers may update their requests; core finishes pending recalculations synchronously before notifying the render
projection. An unchanged submission is a no-op, allowing requests derived in subscriptions to settle without recursive
refresh loops. Keep widget data private and use the final geometry for both drawing and hit testing.

Subscribe and dispose explicitly. Unsubscribe before disposing a contribution so your callback cannot resubmit it.
Contribution changes preserve source, selection, project revision, and compiler input revision. Hidden project slices
use their requests when opened. The lazy loader only imports and installs plugins; it has no layout refresh policy.

Register block drawing with `renderRegistry.registerCodeBlockDrawer(drawer)`. Each callback receives
`{ draw, state, codeBlock, memoryViews }` once per visible block per frame, in registration order.
Drawing coordinates are relative to the presented block origin; web-ui owns the single traversal, presentation geometry and
visibility checks. Layout, source changes and hit testing continue to use the original editor-state geometry. Later
registrations draw over earlier ones, including plugins installed asynchronously. There are no separate block
background, content, foreground, or overlay stages. Registration returns an unregister function for plugin disposal.

A presentation plugin can register `renderRegistry.registerCodeBlockPositionEffect((state, frameTime, suppressOffsets) => resolveOffset)`.
Web-ui calls the effect once per frame. The frame timestamp is in milliseconds. When `suppressOffsets` is true,
the effect should reset any accumulated motion; web-ui ignores its offsets for that frame.
Return a function that supplies a viewport-pixel `{ x, y }` translation for each block, or return `undefined`
for a frame or block that needs no translation. Treat the supplied state and blocks as read-only. Web-ui applies
the translation before drawing and visibility checks; original block positions and input hit areas do not change.
Only the latest registration is active, and its disposer removes it without restoring a previous effect.

Install `@8f4e/editor-plugin-code-block-background` before code rendering. It owns the
base surfaces and corner markers, including their dragged and selected colors. Code rendering
draws nested highlights, the selected-line fill, and text in that order. Other plugins add their drawers after these.
For offscreen blocks, `renderRegistry.registerOffscreenCodeBlockDrawer((draw, renderedBlock, viewport) => ...)` replaces a single
callback in the same traversal. A `FrameBlockPosition` contains the original `codeBlock` reference and its presentation
origin (`x`, `y`) in presented viewport coordinates. The latest registration wins; disposal clears
its slot only if that callback is still registered, without restoring a previous callback. `canvasOverlays` hides
these decorations during screenshot capture. `@8f4e/editor-plugin-offscreen-block-arrows` owns arrow placement and drawing.

Use the drawing surface's text/fill primitives and shared numeric palette indices. `@8f4e/web-ui` exports drawing
types. Plugins own their prepared data and disposal; core stores no widget presentation fields.

Raw source errors live in `state.codeErrors: Record<string, CodeError[]>`. Each producer creates an owner-scoped
publisher with `createCodeErrorContribution(store, 'my-plugin')` from `@8f4e/editor-state`. Use `update(errors)` to
replace its ordered list, and `dispose()` to remove its contribution without affecting other owners. Equal diagnostics
do not notify observers again. `CodeError` carries a zero-based
source line, a message, and the target block's `codeBlockId` and `projectPath`, including for group declarations. Both are
needed because block IDs can repeat across project levels. Compiler and directive errors use
`compiler` and `runtime-directives`; test-runtime publishes failed source assertions under `test-runtime`.
`@8f4e/editor-plugin-error-messages` owns wrapping, reserved rows, colors, and drawing coordinates through the existing
layout/drawer APIs. Core stores no prepared error widgets and applies only generic row contributions.

Register viewport-coordinate drawing below code blocks with `renderRegistry.registerCanvasBackgroundDrawer(drawer)`.
Callbacks receive `{ draw, state, viewport, memoryViews, blockPositions }` above before-sprite GPU layers and independently
of `canvasOverlays`. `blockPositions.ordered` contains the ordered rendered blocks for the current project, including
offscreen blocks; `blockPositions.byCodeBlock` indexes them by the original editor-state object. All drawing
stages share the prepared geometry for the current frame. Web-ui reuses those objects and collections between frames;
consumers must not retain them or read them after the drawing pass. Keep presentation positions out of editor-state and use
the rendered block objects for drawing attached decorations and cross-block connections. Use the frame's `viewport`
for other world-to-canvas projections; `state.viewport` is the logical viewport used by editor input and layout.
`@8f4e/editor-plugin-entry-outlines` draws borders and labels through this hook. Editor-state owns the padded
world-space regions in `state.project.entryBounds`, alongside entry definitions and block membership.
Module insertion selects the first containing entry, including its edges, or allocates a fresh entry outside all
bounds. Bounds update after changes to world layout, projects, or grid dimensions. These semantics work without a drawing plugin.

Shared canvas drawing types are `CanvasDrawer` and `CanvasDrawerContext`.

Register viewport overlays with `renderRegistry.registerCanvasOverlay(drawer)`. The drawer receives
`{ draw, state, viewport, memoryViews, blockPositions }` after code blocks and before context-menu and modal overlays, with
coordinates relative to the viewport's top-left.
The renderer checks `featureFlags.canvasOverlays` before invoking this stage. Keyboard hints live in their
mode-switching plugin; screenshot capture hides canvas overlays through this generic flag.

Register context-menu overlays with `renderRegistry.registerContextMenuOverlay(drawer)`. This stage runs above ordinary
canvas overlays and below modal dialogs, independently of `canvasOverlays`. `@8f4e/editor-plugin-context-menu` uses
this hook for menu presentation. Every drawing stage retains registration order, including late plugin registrations;
rendering does not sort callbacks by input layer numbers.

Register modal sprite overlays with `renderRegistry.registerModalOverlay(drawer)`. This uses the same viewport context
as canvas overlays and runs after context-menu overlays, independently of `featureFlags.canvasOverlays`.
`@8f4e/editor-plugin-dialogs` uses it for dialog drawing and keeps calculated geometry private.

The editor owns dialog content and lifecycle. Plugins dispatch `addDialog` with `DialogContent`
(`{ id, title, text, buttons }`), `removeDialog` with an ID or `{ id }`, and `clearDialogs` to empty the stack.
Adding an existing ID replaces it at the top. `state.dialogStack` keeps original content, with the visible dialog
at the end of the stack (`state.dialogStack.at(-1)`). Buttons specify `title`, optional `action`/`payload`, and optional
`close: false`.
The editor closes a dialog before dispatching its button action by default.

Modal input is blocked by the editor even without a drawing plugin. The editor forwards completed presses through
`dialogPointerDown`. The dialogs plugin resolves its private button geometry and requests `activateDialogButton`
with `{ id, buttonIndex }`; the editor checks the visible dialog and runs the button action. Capture-only input
probes do not activate dialogs. Default and gallery compositions
install the presentation plugin through their deferred registries. Custom compositions must install it to show dialogs.

Register canvas-wide GPU passes with `renderRegistry.registerRenderLayer('beforeSprites', factory)` or
`renderRegistry.registerRenderLayer('afterSprites', factory)`. The factory receives `{ gl, palette }` once the renderer
is ready and returns `{ draw, destroy, loadPalette?, releaseMemory? }`.
`draw` receives `{ state, viewport, memoryViews, blockPositions }` every frame in its stage's registration order,
independently of block culling. `viewport` carries the presented camera and the installed cell dimensions, shared
by both GPU stages and sprite drawers. Palette changes and memory release are forwarded to the layer. Registration
may precede renderer initialization or arrive later; unregistering destroys the active layer, and renderer disposal destroys all
layers before its context. The standard compositions select the dotted background plugin in the before-sprite
stage; bare core installs no canvas background.
Types and generic WebGL resource helpers are exported by `@8f4e/web-ui`.

Connector sprites can use code-block drawers, and a canvas-wide render layer can draw wires from compiler metadata
and presented block positions independently of those sprites. Core has no connector-specific GPU resources, and
compiler semantics do not depend on rendering plugins.
`@8f4e/editor-plugin-texture-runtime` owns editor-frame WASM execution and block-bound `@texture` framebuffer views through the same overlay hook.

Both input adapters emit normalized `pointerdown`, `pointermove`, `pointerup`, and `pointercancel` events.
`InternalPointerEvent` and `CodeBlockPointerDownEvent` are shared contracts in `@8f4e/editor-state-types`.
Core routes both adapters through the same block lookup and interaction phases, independently of module dragging.
Block press events retain the normalized mouse-button bitmask for controls that distinguish primary presses.

Controls subscribe to `codeBlockPointerDown` in capture, set `stopPropagation` when claiming the press, handle
`codeBlockPointerMove` for drags, and release on `codeBlockPointerUp`. Ordinary block press listeners run after
default selection. UI handlers opt into an input layer through `events.on(name, handler, { layer, capture })`.
The `layer` is a plain number, chosen by the plugin's composition when applicable. `INPUT_LAYERS` from
`@8f4e/editor-state-types` names the matching stages: code block, ordinary canvas, canvas overlay, context menu,
and modal overlay. Higher layers receive input first. Within a layer, capture runs before normal, and each phase
runs in reverse registration order. A late plugin therefore receives input before earlier registrations in its stage.
The first handler setting `stopPropagation` prevents remaining handlers and lower layers from receiving the event.
A guard that blocks input before a control claims it also sets `blocked`; adapters use that mark to reject the press
instead of treating the stopped event as widget ownership.

Unlayered listeners retain their existing capture/normal registration order after UI handling. Keep notifications,
startup, disposal, and default state effects unlayered. Code-block controls use `INPUT_LAYERS.codeBlock` on the
forwarded block events; core already targets the foremost block using the reverse of block drawing order.

Event dispatch can select only the capture or normal phase with `{ phase: 'capture' | 'normal' }`. Touch input uses
capture-only probes before starting a viewport gesture. Modal/menu activation waits for a completed press; probing
controls must respect visible modal/menu state. Claimed movement, release, and cancellation use the same input layer.
Unregister with the same `events.off` call as other listeners. Dispatch snapshots layered handlers together and
unlayered handlers separately when each phase begins.

Raw diagnostics remain in `state.codeErrors`. `getCodeBlockErrors(state, block)` from `@8f4e/editor-state` matches
contributor errors to blocks by `projectPath` and `codeBlockId`, independently of any presentation or navigation plugin.
`findCodeErrorLocation(rootLevel, error)` finds an error's current source block and line, if both exist.

Core dispatches `resolveCodeBlockDragTargets` with `{ codeBlock, altKey, targets: [codeBlock] }` before a drag.
Plugins may synchronously replace `targets`; core then moves and snaps those blocks and publishes one position edit.
Block copy/paste belongs to `@8f4e/editor-plugin-code-block-copy-paste`. Its factory receives browser read/write functions; core has no clipboard callbacks or copy/paste actions. Grouping receives its own writer for Copy Group. Keyboard-editing separately handles native text pastes at the caret.

`insertCodeBlock(store, { x, y, code })` inserts one source block with automatic entry assignment and returns its
handle after source preparation and layout settle, or `undefined` if no block is inserted.
`insertCodeBlocks(store, { x, y, blocks })` inserts a source batch at a viewport position, preserving relative positions,
source names, references, group membership, and nested entry tables. It returns only the created blocks in input order.
Both insertion helpers ignore writes in view mode or attempts to create the reserved root `constants env` block.
Only `@pos` is rewritten for placement. Callers can use the returned blocks' settled
geometry to position subsequent insertions. `serializeCodeBlocks(blocks, anchor, state.project.longDirectiveArguments)`
returns portable `SerializedCodeBlock` sources with relative coordinates, recursively owned project slices and original
long directive arguments. These helpers contain no browser or clipboard format handling.

The switch and button plugins own their directives, memory resolution, interaction, and drawing. Each keeps widget
data in a per-instance WeakMap. Buttons write their on value while pressed and their off value on release.
The wave plugin owns `@wave`, `@wave2`, and `@wave4`, including their layout space, typed samples, playheads, and drawing.
The piano plugin owns `@piano`, key geometry, runtime note toggling, drawing, and its save-to-code menu action.
The slider plugin owns `@slider`, its geometry, drag interaction, live drawing, and save-to-code menu action.
Meter, plot, and bars plugins own their typed-memory visualization and layout. Scope samples one typed value
into a private JavaScript history and renders it beneath the directive. Crossfade owns its float-memory
interaction and drawer. Watch and stack own separate inline value overlays; their factories receive a
`prefersReducedMotion` function from the host. None of these features adds fields to core code-block state.
The screenshot plugin owns the main-menu action, temporary overlay visibility, PNG encoding, and browser file saving.
The project-new plugin owns New Project and uses the generic project-loading operation.
The project-files plugin owns Open From Disk, Save/Export, serialization, browser writes, and the private
file association. Its export-only entry point provides one-shot source export without an association.
Both factories receive the input element. The WebAssembly-export plugin receives a document and compiler
byte getter, and owns WASM Blob creation and browser file writing.
The execution-toggle plugin owns the Skip/Unskip menu item and its action. The tooltips plugin owns selected-line documentation, stack analysis, live memory values,
layout, animation, and overlay drawing, with its state private to each installation. Nested block shading remains
built in. The core installs no plugins by default; `@8f4e/editor-default` selects the standard set.

The grouping plugin owns `; @group <name> [nonstick]`, private group membership, grouped dragging, copying,
and all visual-group menu actions, including group execution toggling. Nested language-level project
groups (`group … groupEnd`), their navigation, and memory scopes remain in core.

The favorites plugin owns `@favorite` detection, Favorite/Unfavorite editing, and Jump to navigation menus. Core
provides generic directive parsing and block jumping. The memory-connection-removal plugin owns its block-menu item, enabled
state, and source transformation for disconnecting intermodular memory defaults. Both receive the clicked block
through their action payload and respect edit mode; their menu entries disappear when the plugins are omitted.
The public `removeDirective` helper edits generic directive comments without coupling core to either action.

The assertion-markers plugin draws runtime results over assertion line numbers using current block layout; core
keeps the results and inline failure messages. Keyboard-to-memory input and MIDI input live in their plugin packages.
Their factories receive the input target or navigator and compiler-resource getters from the host. Each plugin
owns its configuration schema and cleanup. MIDI also owns its WASM instance and export cache; there is no separate
environment-plugin manager in core.

The URL loader owns browser fetching and caching, download-indicator lifecycle and its read-only config provider.
The independent bin-config plugin registers the group-local binary config namespace, config-size generates byte
size constants, and the config-to-memory-binder plugin receives current runtime memory bytes through an injected getter.
The shared plugin context carries no browser resources or binary asset fields.

Plugins contribute source to generated `env` constants blocks by replacing their own scope map:

```ts
store.set('envConstantContributions.myPlugin', {
  '': ['const ROOT_VALUE 42'],
  'audio/voice': ['const LOCAL_VALUE 10'],
});
```

Keys are canonical project group paths; the empty path denotes the root. Core combines contributed lines in each
scope after resolving authored project configuration, independently of the visible group. It always provides a root
`env` and creates child environments only while their scope has nonempty contributions. Contributions to paths not
present in the project have no effect. Every project open discards saved `constants env` blocks in all scopes and
regenerates them from current contributions. The generated blocks are read-only at `(0, 0)` and cannot be edited,
dragged or deleted. Authored attempts to insert or rename a block to `constants env` are ignored in any scope; other
block types named `env` remain ordinary authored source. Each plugin removes its own contribution key when disposed.
The registry contains source lines only; feature metadata stays private to its owner.

`@8f4e/editor-state` exports shared source-edit, directive-argument, row-layout, text-wrapping, stack-value formatting,
tab-aware text measurement, module identity, and compiled-function lookup helpers. Its `/memory` entry
exports memory scope, identifier, element-count, and typed-value resolution, plus `getMemoryDefaultEdits` for rewriting
resolved memory defaults in their source modules. Each group of values is edited together, even across module owners.
Plugins use these public exports rather than importing core files.
`serializeToProject` and `getExportBaseName` provide shared project-model serialization and naming;
`logError` records failures in the editor console. These helpers and filename configuration remain available
independently of the export and persistence plugins.
Project-model serialization lives under `project/serialization`; filename configuration belongs to
`editor-config`. The project-files package owns its private `.8f4e` text formatter.
`serializeToProject(state)` and `serializeProjectLevel(level)` return immutable models that share unchanged source
and entry arrays throughout nested groups. `serializeToProject` expands long directive arguments for portable source.
`serializeProjectLevel` keeps the live source labels for compiler input. Both preserve fixed field order and canonical
block order for JSON comparison.

## Project changes

API revisions, history, and session persistence share `state.projectChange`, a record containing a monotonic
`revision` and an operation `kind` (`edit`, `generated`, `longArgument`, `replace` or `restore`). Authored source edits also carry a history policy.
The public `editor.editing.getRevision()` token combines that revision with its editor-handle identity.
Reading a revision does not serialize the project. Loads invalidate existing tokens even
when the new source is identical, and undo/redo advance the revision when restoring earlier content.

Source-mutating plugin actions use `store.projectTransactions.apply({ updates, inserts, deletes })`. An update supplies
`{ codeBlock, code }` with replacement source, an insertion supplies `{ targetLevel, source }` with source and optional
entry/child-level data, and deletion supplies existing block handles. All three collections are optional and form
one synchronous transaction. Existing blocks and project levels retain their identities. For simple source-only
changes, `applyCodeBlockSourceEdits(store, edits)` is a convenience adapter; `insertCodeBlock` and `insertCodeBlocks`
adapt viewport coordinates to authored positions, and `deleteCodeBlocks(store, blocks)` adapts a deletion batch.
Both `projectTransactions.apply(plan, options)` and `applyCodeBlockSourceEdits(store, edits, options)` accept a history policy:
`debounced` (default) or `checkpoint`. Changes confined to the generated managed environment publish a `generated`
change without affecting history; authored changes in the same transaction still follow the requested policy.
Plugins use `projectTransactions.setDirectiveArguments(edits)` to update existing runtime directive arguments in a
single transaction. The service keeps values of up to 64 characters inline, compacts longer arguments, and updates
existing references in place. Reference-only updates publish a `longArgument` change without
recording the old value in history or invalidating compilation. Set `replaceReference: true` on an edit to
replace its source token and preserve the old value for undo. Token replacements follow ordinary source history
and compilation invalidation.

The service prepares source metadata, settles configuration and
synchronous generated source, refreshes available layout, and publishes the final change. Only actual changes to
the settled source, entries, membership or retained directive argument values advance revisions. Changes confined to existing ordinary comment text at
the same line positions leave compiler inputs unchanged. Source mutations and derived environment changes belonging
to one transaction publish once through `projectChange`. New contributions made during completion notifications settle
in a follow-up transaction; callers cannot start new source edits inside another transaction.
Repeated updates are folded to their final intent and duplicate or ancestor-covered deletions are normalized once;
updates or insertions targeting deleted levels are rejected before modifying any live source. Updates and deletions
targeting read-only blocks are ignored, as are insertions and final source updates attempting to create another root `constants env`.

Callers own edit-mode checks and source transformations; they must not mutate published source or project membership
directly, or separately publish the operation. Asynchronous work completes before a transaction starts; transactions
never wait on a grid, font, compiler, or runtime. Global configuration comes from config providers, not generated
`env` blocks, so environment contributions cannot feed back into their own configuration inputs.

The public editing API checks revision and command preconditions before using the same service with checkpoint
history policy. It does not validate the program; invalid and incomplete source is legitimate editor content. Real
checkpoints emit `beforeProjectEdit` before changing authored source, allowing history to commit pending typing. Unchanged
batches leave pending history, compiler inputs and revisions untouched. Selection and view navigation do not publish.
Public insert commands target the root by default, or the child project of `groupBlockId` (the existing block handle
returned by `getEditorBlockId`). They do not identify projects by name-based paths.

Project loading translates compiler/file data into editor-owned source. Undo and redo restore immutable authored
snapshots that share source arrays and retain block identities, boundaries and draft entry and position metadata.
Restoration reuses surviving managed environments within their owning levels and regenerates them from current contributions.
Both use the same reconstruction,
settlement and publication boundary, with `replace` and `restore` kinds. `compilerInputRevision` remains a separate signal for compilation
inputs. History and session persistence consume completed `projectChange` records, not intermediate source mutations.
The transaction service exposes `store.projectTransactions.capture()` and `restore(snapshot)`.
`sameProjectSnapshot(a, b)` from editor-state compares authored snapshot contents independently of the allocation
counter. The optional [undo/redo plugin](../../plugins/undo-redo/README.md) uses these services and owns the history
action listeners. Core editors without it still apply and publish edits normally.
Navigation follows attached project levels, and history restoration reconciles remembered views by the owning blocks' identities
within each parent level. Renaming a group or temporarily using duplicate names therefore does not transfer its view to another
group. Name-based project paths remain unchanged for compilation and file data.

## Project loading

Hosts can provide a compiler-owned `ProjectObjectModel` through `initialProject`, or dispatch `loadProject` with
`{ project }` later. Core loads initial content after sizing the viewport. Project preparation through
`prepareInitialProject` completes before the renderer loads the selected font, settles layout and first-visit placement,
and draws the first frame. The `ready` event follows that frame.

The project replacement transaction emits `projectWillReplace` before publishing a new project tree or derived
configuration, including when reopening identical content. Plugins can subscribe to it to release outgoing project
resources or invalidate project-owned state. Ordinary edits and undo/redo do not emit it. The subsequent
`state.projectChange` publication with kind `replace` remains the settled notification; compiler-dependent consumers
can then wait for the next accepted compiler result.

Core assigns an opaque `state.project.id` to each project. The outgoing ID is still current during
`projectWillReplace`. Core publishes the incoming ID before the new root and directive notifications.
Edits, undo and redo retain the ID. Session restoration can supply the saved ID with
`loadProject({ project, projectId })`. The ID stays outside source, compilation and history snapshots.

New Project and Open From Disk belong to the project-new and project-files plugins, respectively. Core has no
file callbacks or file-association flags; undo/redo
restore snapshots directly within the current project.

Session restoration and autosaving belong to `@8f4e/editor-plugin-session-persistence`. Project URL fetching and
parsing belong to `@8f4e/editor-plugin-project-url-loader`. Both plugins use generic project loading, and their factories
receive storage or fetch from the host. Core has no session callbacks, storage quota state, or URL fetching callback.
Example project browsing belongs to the host. Built-in module browsing belongs to `@8f4e/editor-plugin-example-modules`,
whose factory receives lazy source loaders. Core retains generic menus and block creation.

## Docs

The `@8f4e/editor-core/docs` collection directory and `@8f4e/editor-core/docs/*.md` subpaths are exported for reference tooling.

- `docs/runtime-directives.md` - Runtime directive syntax (`; @...`) and directives supported by the editor.

## Editor Config

Configure editor settings with `; @config <path> <value>`. The `@8f4e/editor-plugin-config-directive` plugin owns
this syntax and is installed eagerly in the default, gallery and landing compositions. Custom hosts must include
it if they want project source to supply configuration.

- Web-ui contributes the schemas and validation for `font` and color overrides. Editor-state resolves values
  contributed by registered config providers against the same generic configuration schema registry.
  Each schema path is either an object namespace or a leaf; alternative leaf types can be described with `anyOf`.
  Invalid provider values produce diagnostics.
- Providers can contribute authored strings or native `Uint8Array` values. A schema with `type: 'binary'`
  resolves a base64 string into a byte array or accepts an existing array unchanged. Resolved binary values are opaque
  leaves: providers and consumers must not mutate published arrays. Publish a new array to signal a change;
  config resolution compares arrays by reference without reading the bytes, and caches decoded strings while
  their declarations remain active. Provider data is not serialized as project source.
- Consumers read values independently of the provider and write editable values through `store.setConfigValue`.
  The provider owns its source or other persistence mechanism. The textual `@config` provider encodes edited
  binary values back into base64.
- Resolved `editorConfig` contains global settings supplied by providers. Schemas declaring `scope: 'group'` instead store
  their effective values and provider origins in `state.editorConfigSources.byGroupPath` (the empty path is the root).
  Levels without group-scoped overrides have no entry. Read individual resolved values with `resolveConfigValue` or their
  origin with `resolveConfigSource`. Temporary font selections belong to
  `state.appearance.fontOverride`; web-ui selects the override without changing or re-resolving project configuration.
- Runtime plugins own their independent `audioRuntime.enabled`, `workerRuntime.enabled`, `testRuntime.enabled`, and `textureRuntime.enabled` settings.
- Extensions can contribute schema-backed config roots; runtime packages use this for paths like `; @config audioRuntime.sampleRate 48000` and `; @config audioRuntime.audioOutBufferLAddress audioout:buffer`.
- `; @config export.fileName <value>` controls the base file name used by editor export actions.
- `; @config color.<path> <value>` controls base palette colors.
- `; @config textureRuntime.<field> <value>` configures the opt-in texture runtime, which controls entry execution once per editor frame. `; @textureUpload <address> <format> <width> <height>` declares a source, and `; @texture <address> <magnification> <width> <height> [<x> <y>]` displays a full or cropped view while reserving block space.
- Base colors accept hex with optional alpha, `rgb()` / `rgba()`, and `transparent`. The palette contains `canvas`,
  `surface`, `ink`, `muted`, `primary`, `secondary`, `tertiary`, `highlight`, `detail`, `stroke`, `positive`, `warning`,
  and `negative`. Optional accents preserve independently authored hues and opacity.
  Web-ui resolves shades and fixed opacity variants independently of the font atlas.

Example color overrides:

```txt
; @config color.canvas #660099
; @config color.surface #1a0b24
; @config color.ink #f6eff8
; @config color.primary #d9a6ff
```

- `docs/color-paths.md` - Configurable color paths for `; @config color.<path> <value>`.

## Font

`EditorOptions.defaultFont` selects the font used when project configuration has no font directive. It defaults
to `ibmvga8x16` in core. Pass any sprite-generator font name, such as `pixelcode6x12`; web-ui uses it during startup
and after a directive is removed or a project is replaced. This preference does not enter project configuration,
history, or serialized source. Browser compositions choose their device-specific defaults before initializing core.

Select the editor font with a global runtime directive using a [size alias or exact font name](docs/runtime-directives.md#config).
Web-ui owns supported fonts, defaults, atlas loading, and
configuration subscriptions. State uses the resulting grid dimensions for layout and hit testing:

```txt
; @config font medium
```

The supported catalog is `FONT_NAMES` from `@8f4e/sprite-generator`, ordered by pixel-cell area. In the default and gallery
desktop editors, the independent font-preview plugin uses Cmd/Ctrl+- and Cmd/Ctrl++ (or Cmd/Ctrl+=) to step through
that catalog temporarily, stopping at either end. Equal-area fonts remain separate steps; cell dimensions may vary
independently between fonts. Previewing does not change the resolved source configuration or saved files; loading a
project clears the preview after its source configuration settles.
Web-ui emits `fontChanged` with `{ font }` after installing a different font atlas and settling its grid. The
font-preview plugin uses this notification to show the new font's name, credits and all 256 characters in a 16×16 grid
for three seconds. The panel scales down to fit smaller viewports.

Runtime execution belongs to ordinary browser plugins. Each receives compiler getters through its factory, imports its own worker/worklet assets, contributes schemas and constants, and publishes its own info namespace. The audio plugin can borrow a host-supplied AudioContext. Runtimes can run concurrently; core owns no execution registry or selector. Shared `state.info` records remain available as data; updates do not invalidate code-block layout or text render data. Memory-writing plugins receive a `writeMemory(target, value)` function directly from their host.

Core advances `state.compilerInputRevision` after compilation inputs change. Install `@8f4e/editor-plugin-compiler` to observe that revision, schedule compilation and publish diagnostics, compiler metadata, and statistics. Core consumes its `compilationSucceeded` event with `ProgramArtifacts` (`memoryRef`) to update generic memory views. Public editor options no longer expose a callbacks bag; core constructs its internal browser callbacks. The compiler factory returns stable artifact getters and a memory writer for dependent feature and runtime plugins; core has no compile callback. Plugins dispose in reverse installation order, releasing runtime resources before their compiler dependency.

Compiler metadata, compilation progress and runtime memory updates do not automatically invalidate block layouts.
Plugins observe accepted `state.compiler.result` to update their bindings and presentation, and update their layout
contributions if space requirements change. Memory displays and controls read live memory.
