# Specular Sky Call Fusion Release

Prepared against main217fdf9d9680ed9e91c35b18e150697901cd49b8.
One production file changes: shared ray-lighting-stage-builder.js derives a
single sky call in Specular Solar from mutually exclusive water/dry misses.
No new passes, bindings, record layouts, feature defaults, scene content,
precision/step budgets or altered floating expressions. Browser/native use the
same generator. Tests/QA fixture repairs are isolated from production imports.

Measured work commitbc3e3916c:
https://github.com/Eye-Studio/air/commit/bc3e3916c
Method/raw gates: docs/specular-sky-call-fusion-2026-11-06.md in that commit.
Actual same-EXE captured-frame DXC build-mode Solar A/B/A
12241.240/8898.629/12283.651ms,27.306..27.557% compilation improvement.
Vulkan component medians16.972144/17.100560/16.953520ms, less than1% regression,
within predeclared5% nonregression gate. All native images retain their own
backend baselines; optimized-mode source fusion also retains its own baseline.
Known original browser/native numerical differences remain; strict exit1 is not
waived. Not ordinary browser startup, whole-sceneFPS or universal compiler proof.

157464branch/read/call-order cases, exact production/candidate function equality,
six wet/cloud variants, actual captured5module Naga and both native backends.
Web build151.9s/native offlinecheck12.49s PASS.42focused tests/38PASS/4optional
Naga skips; actual Naga acceptance is independent of those skipped host tests.
Historical Solar whole-module pins remain unchanged by reversing only accepted
wrap+fusion. Closed split fixtures restore canonical historical leaf only when
requested, not a newly accepted experiment. No QA probe/capture dependencies in
the selected release; no mode flags or native diagnostic changes are selected.

Clean selected-tree tests, CI and exact public HTTPS verification are separate
pending delivery gates. Browser Use is unavailable; no ordinary browser image,
Chrome/Dawn startup or foregroundFPS acceptance claimed. Prior URL safety stops
are not bypassed. Full engine/game/geography/water/platform goal remains ACTIVE.
