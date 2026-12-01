---
title: 'TODO: Share editor plugin test setup'
priority: Low
effort: TBD
created: 2026-10-27
issue: null
status: Completed
completed: 2026-11-30
---

# TODO: Share editor plugin test setup

Plugin tests repeat setup for compiled projects, memory, editor lifecycle, and drawing. Explore shared test support
to reduce this duplication while keeping each plugin's tests clear. Decide the scope and API later.

## Resolution

[PR #1608](https://github.com/8f4e/8f4e/pull/1608) introduced the [shared test harness](../../../editor/core/editor-plugin-testing/README.md)
and piloted it on bars, meter, plot, and crossfade. The rollout replaced the remaining copied event and drawing
helpers and extended the harness to suites that defer compilation, replace live memory, or load a project through
an asynchronous listener. Feature-specific input, timing, browser, and rendering fixtures stay local to their tests.
