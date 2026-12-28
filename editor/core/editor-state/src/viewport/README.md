# Viewport Feature

Editor-state owns the logical viewport position and dimensions. Browser input plugins forward pointer, wheel, and
touch movement. Web-ui can present a transition without changing the logical viewport.

## State and coordinates

The logical viewport stores its center in fractional grid coordinates. Changing fonts or resizing the canvas keeps
that grid point at the center. The editor derives the top-left pixel coordinates `state.viewport.x` and
`state.viewport.y` from the center, the canvas dimensions `width` and `height`, and the grid sizes `vGrid`
(column width) and `hGrid` (row height).

```text
x = Math.round(centerColumn * vGrid - width / 2)
y = Math.round(centerRow * hGrid - height / 2)
```

Only the pixel origin is rounded. Repeated changes to the grid or canvas size preserve the fractional center.

Grid dimensions start at zero, without assuming a font's cell size. Source loading, configuration resolution, and
compilation may proceed immediately; pixel layout waits for positive grid dimensions. The renderer supplies its grid
dimensions through `setGridSize` when they are known.

`markGridSizePending(state)` marks the requested grid unavailable (`state.gridSizeReady = false`) while keeping
the previously installed dimensions usable for layout and drawing. `setGridSize(state, events, size)` installs the
positive dimensions and dispatches `gridSizeChanged` when they differ, settling layout synchronously. It then calls
`settleGridSize(state, events)` to mark `state.gridSizeReady` true and resolve any pending first-visit placement.
When a pending replacement is canceled or fails, the renderer calls `settleGridSize` directly on the still-installed
positive grid, without changing its dimensions or invalidating layout. A newly installed font may also use the same
dimensions.

Block positions use world coordinates. Canvas coordinates are relative to the canvas's top-left corner; convert
between them with the viewport offset:

```text
worldX = canvasX + viewport.x
worldY = canvasY + viewport.y
canvasX = worldX - viewport.x
canvasY = worldY - viewport.y
gridX = Math.round(worldX / viewport.vGrid)
gridY = Math.round(worldY / viewport.hGrid)
```

Source positions use grid units. Drawing and hit testing use pixel coordinates.

## Updates and navigation

- `updateViewport(state, x, y, events, source?)` converts a pixel origin to a grid center and emits `viewportChanged`
  when the pixel origin changes. The optional source distinguishes manual panning (`pan`) from navigation to a block
  or home (`navigation`). Either takes precedence over a pending first visit.
- `resize(state, width, height, events)` updates the canvas dimensions and emits `viewportChanged` when the pixel
  origin changes.
- The viewport effect handles unconsumed `pointermove` and `viewportscroll` input, as well as `resize` events.
  Wheel scrolling adds the signed `deltaX` and `deltaY` to the viewport position, independently of block dragging.
  Pressed pointer movement pans in the opposite direction. Manual panning leaves the viewport at its final pixel
  position without aligning it to the grid.
- `centerViewportOnCodeBlock(viewport, block, options)` calculates a grid-aligned target with optional alignment.
  `centerViewportOnCodeBlockCursor` calculates a target centered on the highlighted source line.
- Directional navigation and jumping to a block commit the destination immediately. Any visual
  transition belongs to web-ui, not editor-state.
- Each project level remembers its grid center in browser memory. Returning to a level restores that center using the
  current font and canvas size. Group navigation follows owning block identity and places the destination immediately.
  Project restoration requests placement once after synchronous project-change subscribers settle. Remembered centers
  take precedence. First-visit placement waits while the selected grid is pending. Once layout has settled, core dispatches
  `resolveInitialProjectViewport { level, position }`, allowing plugins to replace the default origin synchronously.
  Leaving a level before this happens does not remember the temporary origin. Project serializers omit remembered views.

## Rendering ownership

Web-ui owns visibility checks using presented block bounds and viewport dimensions. Offscreen arrow projection and
drawing belong to `@8f4e/editor-plugin-offscreen-block-arrows`, which uses the presented block coordinates.

## References

- Shared viewport construction and pixel conversion: [editor-state-viewport](../../packages/viewport/src/index.ts)
- Position updates: `updateViewport.ts`
- Dimensions: `resize.ts`
- Input effects: `panAndResize.ts`
- Centering: `centerViewportOnCodeBlock.ts` and `centerViewportOnCodeBlockCursor.ts`
- Grid alignment for navigation targets: `roundToGrid.ts`
- Grid availability and updates: `gridSize.ts`
- Remembered views and initial placement: `updateViewport.ts` and `getProjectViewportPosition.ts`
