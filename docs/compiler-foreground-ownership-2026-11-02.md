# Compiler Foreground Ownership Across Source Publication

## Bug And Fix

Browser rhi/webgpu-pro-pipelines.js previously retained active compile/family
promises as foreground blockers, but reclassified leaves dynamically when a
different cached terrain source bank became active. A queued retained leaf could
become background, blocked by its OWN promise/family. A later child of a retained
family could similarly inherit the obsolete bank without inheriting its priority.
This is a scheduler dependency cycle, not evidence of a driver compiler hang.

Capture foreground ownership at request time; pass it through transport-family
children and prevent those leaves from demoting themselves. Originally inactive
jobs remain background until their existing gate opens or they become current.
Aerial producer jobs remain background. Stop/abort/lazy-transmission gates are
unchanged. No shader equations, pass counts, bindings, assets, scene settings or
native source changes are included in the isolated fix.

## Evidence And Limits

Independent Leibniz added five regressions in tests/compiler-admission.test.mjs.
They exercise the real production queue with policy expressions extracted from
the actual source. The old-policy counterfactual stays queued under its own
held gate, then stops cleanly without timing out. Captured/inherited ownership,
inactive-job gating, Aerial exclusion and actual child-option propagation pass.
Focused14PASS/zero skips; no paid Cursor retry (existing executor breaker).

This proves the modeled ownership cycle and new scheduling policy, not that
every reported browser stall had this cause, cold NVIDIA compilation is now
fast, Earth FPS is fixed, or native platforms implement this browser scheduler.
Clean release/full-suite/build/delivery evidence must be recorded separately.
