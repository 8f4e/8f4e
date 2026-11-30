---
title: 'TODO: Share editor plugin test setup'
priority: Low
effort: TBD
created: 2026-10-27
issue: null
status: Open
completed: null
---

# TODO: Share editor plugin test setup

Plugin tests repeat setup for compiled projects, memory, editor lifecycle, and drawing. Explore shared test support
to reduce this duplication while keeping each plugin's tests clear. Decide the scope and API later.

The [pilot harness](../../editor/core/editor-plugin-testing/README.md) covers bars, meter, plot, and crossfade.
This TODO remains open for evaluating the harness in other plugin suites, including tests that defer compilation or
replace live memory.
