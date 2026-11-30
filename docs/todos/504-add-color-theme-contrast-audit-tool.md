---
title: 'TODO: Add a color-theme contrast audit tool'
priority: Medium
effort: 1-2d
created: 2026-10-21
issue: null
status: Open
completed: null
---

# TODO: Add a color-theme contrast audit tool

## Problem Description

The editor-palette package already provides source-over compositing and contrast calculations. Its tests check a few
specific palette roles, including `inkOn` over `inkBase` and text over a translucent surface. Screenshots can show pixel
changes, but neither individual palette assertions nor screenshots audit the color pairs that drawers use across a
complete theme.

The missing pieces are a maintained inventory of important rendered pairs, a reusable audit against that inventory,
and a command that reports failures across the default and bundled example themes.

## Proposed Solution

Add a reusable contrast audit alongside the editor's palette model. Accept a resolved palette or base overrides
resolved through the same code as the editor. Evaluate a registry of critical semantic foreground/background pairs
chosen by drawers, and report the measured ratio, required target, and pass/fail result for each relationship.

Each registry entry should identify:

- the foreground palette token selected by the drawer;
- the immediate background or ordered compositing stack;
- whether the element is text or meaningful non-text UI;
- the target contrast ratio and a short explanation of the relationship.

Reuse the existing contrast and compositing helpers, applying them to the actual background layers in order.
Provide both human-readable output for theme authors and structured results for tests and CI without depending
on a running editor or browser.

## Anti-Patterns

- Do not compare every possible pair of theme colors; audit only relationships that can actually overlap in rendering.
- Do not compare translucent source values without compositing them against their real background stack.
- Do not treat screenshot approval as evidence that a color pair has sufficient contrast.
- Do not make the pure contrast calculator depend on browser canvas APIs or project-source parsing.
- Do not fail decorative color relationships that carry no text, control boundary, state, or other meaningful signal.

## Implementation Plan

### Step 1: Define the critical relationship registry

- Inventory rendered foreground/background pairs across editor text, menus, dialogs, tooltips, errors, connectors, and
  interactive controls.
- Represent each relationship as typed data using palette tokens rather than duplicated literal colors.
- Include `inkOn` over `inkBase` as the first control-specific case.

### Step 2: Audit the resolved relationships

- Reuse the existing pure contrast and source-over helpers in [editor-palette](../../editor/core/editor-palette/src/color.ts);
  do not duplicate the contrast formula or color parsing.
- Compose registered background layers from back to front, then compare the composited foreground against the
  visible background.
- Cover opaque, translucent, same-color, high-contrast, and multi-layer audit cases with focused tests.
- Return actionable diagnostics containing the paths, resolved colors, measured ratio, and required target.

### Step 3: Add a theme-audit entry point

- Accept either a `ResolvedPalette` or overrides passed through the production `resolvePalette` path.
- Provide a command or Nx target that prints a compact report and exits non-zero when required relationships fail.
- Offer structured results so package tests can assert individual failures without parsing terminal text.

### Step 4: Cover repository themes

- Audit the default color scheme and the color configurations bundled with example projects.
- Document intentional exceptions narrowly instead of weakening a target for every theme.
- Add the audit to the appropriate verification workflow once the current theme set has an accepted baseline.

## Validation Checkpoints

- Run editor-palette unit tests and typecheck through Nx, plus sprite-generator checks if drawer relationships change.
- Verify known black/white, same-color, translucent, and layered examples against independently calculated ratios.
- Confirm a theme with a low-contrast drawer shade pair fails with a diagnostic naming both tokens.
- Confirm the default theme and every bundled theme are enumerated by the repository audit command.

## Success Criteria

- [x] The palette package provides pure contrast and compositing helpers.
- [ ] A pure audit API measures registered relationships for a resolved editor scheme.
- [ ] Critical foreground/background relationships chosen by drawers are defined in one typed registry.
- [ ] Alpha colors are composited against their actual background stack before measurement.
- [ ] Reports identify the semantic paths, resolved colors, measured ratio, and required target.
- [ ] The tool supports both human-readable and structured output.
- [ ] Default and bundled example themes can be audited through an Nx target.
- [ ] Registry-driven coverage includes the shared control-knob foreground/background pair.

## Affected Components

- `editor/core/editor-palette/` - Audit evaluation built on existing color resolution and contrast helpers.
- `editor/core/sprite-generator/` and editor drawers - Source of the actual rendered relationships.
- `examples/src/projects/` - Bundled theme inputs and any narrowly documented fixes or exceptions.
- `editor/core/editor-core/docs/color-paths.md` - Documentation of audited semantic relationships.
- Nx project configuration - A reusable contrast-audit target for local checks and CI.

## Risks & Considerations

- A semantic role may render over different backgrounds in different states; the registry must describe each real
  critical relationship rather than assume one universal background.
- Translucent canvas layers can require more than one compositing step, and using the wrong backdrop produces a
  misleading ratio.
- Contrast targets differ between ordinary text and meaningful non-text UI. Store the target per relationship instead
  of applying one threshold globally.
- Some failures may expose a need for non-color cues rather than a different palette; the report should not imply that
  changing color is always the correct fix.

## Related Items

- [TODO 502: Add browser-driven accessibility color-scheme overrides](502-add-browser-driven-accessibility-color-scheme-overrides.md)
- [Color paths](../../editor/core/editor-core/docs/color-paths.md)

## References

- [WCAG 2.2: Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
- [WCAG 2.2: Non-text Contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## Archive Instructions

Set `status: Completed` and the completion date, move this file to `docs/todos/archived/`, and update
`docs/todos/_index.md`.
