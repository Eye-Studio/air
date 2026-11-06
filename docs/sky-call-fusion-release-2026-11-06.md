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

## Selected Tree And Clean Tests

Release d582807f750fd6565d40e625ae3164017a0ac5eb, tree
7c1bf52fdd000ecb6a60687b9760ecce20f167d5, contains exactly7selected paths:
shared generator, standalone core test,3related test updates, historical compact
fixture and this receipt. Shader blobc0a1201b8bf539bd79c2886dec4d8294f1eafbfb
equals the measured/integrated work source. Package/lock/Docker/workflow inputs
unchanged. No broad branch merge or forcepush; ordinary index hash/HEAD preserved
through a separate Git index. Non-force main publication succeeded.

Complete tracked tree exported to a fresh local directory. Initial3185test run
had2missing-input failures (root-local Jolt package and generated BMNG tiles).
Mounted existing pinned node_modules and prebuild-SHA-verified BMNG tiles via
local junctions; tracked test sources unchanged. Repeated full clean-tree run:
3185total/3126PASS/0FAIL/59skip,50.653s. Optional GPU/native/asset gates skipped
there remain separate from executed capture/Naga/hardware checks above.
Compressed log: docs/evidence/sky-call-fusion-release-20261106/clean-tests.log.gz.

## Verified Delivery

Deploy42232979283 completed SUCCESS2026-11-06T14:24:43Z, build-push127943277060
and deploy127945209046 successful. World-data-check skipped normally. Actual
build logs show terrain15/imagery19/pyramid22/detail26 CACHED; ordinary npm
prebuild reverified prepared packs, frontend build91.2s. Runner headroom gate
passed; no cleanup/rerun/extra Telegram diagnostic. Postbuild disk space was not
independently measured. Data preparation cache is NOT GPU shader cache.

Independent trusted HTTPS verify-web-release passed exactd582 revision, clean
build14:23:10.362Z, landing/game references, five bundles and four UI assets.
Actual app.799b00be8c.js1819570B, character.e339d0eda0.js1026663B,
styles.be87a848e6.css10239B. Local obfuscated output differs, as expected; source
revision identity is not cross-build app-byte identity. Selected CI log/public
JSON/clean-test log retained in docs/evidence/sky-call-fusion-release-20261106/.

This confirms delivery, not ordinary Chrome/Dawn compile time, image/FPS or
native/browser parity. Do not redeploy or repeat Telegram checks unchanged.
Workflow: https://github.com/Eye-Studio/air/actions/runs/42232979283

Metadata-only main412ef2af2c3c7a01d7456a8fe9746c1ab503f356 subsequently publishes
this delivery record/evidence and minimal skill/handoff notes. Expected public
runtime revision remainsd582, not that documentation commit; no new deploy.
