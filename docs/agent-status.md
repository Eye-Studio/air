# Current Agent Handoff

## Goal And Priority
Goal ACTIVE/incomplete; preserve ALL gates in docs/platform-parity-goal.md.
Priority ordinary Earth/Rocket FPS, multi-minute NVIDIA startup and shared
browser/native source. No end-to-end fix claimed. Older detailed handoff is
retained at 1dc6e6fc3:docs/agent-status.md; use only for a specific gap.

## Latest Evidence
- Capture-only conformity completed: docs/conforming-terrain-boundary-2026-11-16.md.
  Actual4664tris/2397verts,286cross-tile pairededges,0newsourcequeries/preparation.
  ALLoldsourcevalidations invalidated. No GPU/root/physics/FPS/runtime admission.
  Next recompute viewlimits + original13training/3holdout source samples.
- ACTUAL seam+persistence run: docs/pooled-terrain-seams-2026-11-16.md.
  docs/evidence/pooled-terrain-seams-20261116 has binary247872B+manifest+report.
  DECODE futuregeometry, no unchanged reprepare.24neighbors/9corners,12mismatches,
  maxgap.744467009m pair4/8; corners≤3.62e-12m.0additionalfieldqueries, no admission.
  Next conforming boundary refinement with affected error receipts invalidated.
- Pooled preparation ONErunSUCCESS16/16: docs/pooled-terrain-preparation-2026-11-16.md.
  64317calls/4546tris/13638holdouts/50rounds, same250000calls/32768reservations.
  Tile9=27499calls/1861tris/7rounds. No persisted meshes (metadataonly), no seam/
  continuous/root/GPU/FPS admission. Next changed seam+mesh persistence harness.
- Same-plane subdomains: docs/actor-subdomain-certificate-2026-11-16.md.
  Saved16:1unknown/15bounded/60childassessments/0final ortrainingpasses.6newtests.
  STOP depth/certificate retry. Next shared GLOBAL resource scheduling for actual
  mesh refinement with TOTAL250000calls/32768triangles unchanged, no retry sweep.
- Piecewise C0: docs/actor-piecewise-gradient-2026-11-16.md. Saved16allbounded,
  ZERO finalpasses; oldTaylor fullresult SHA preserved through kernel extraction.
  No scalarqueries/prepare/GPU/runtime/FPS. Next bounded same-plane subdomain
  certificate must prove exactcoverage, not silently round midpoint vertices.
- Correlated Taylor: docs/actor-cell-taylor-2026-11-16.md. Saved16 domains:
  14unknown; index10 +/- .089704m <.099897FINAL but >.8training; index13FAIL.
  17focused tests incl retained evidence,0new fieldqueries/preparation/GPU.
  No app import/WGSL/Math/sourcegeneration/root/physics/FPS acceptance.
- Actor-cell residual component: docs/actor-cell-residual-2026-11-16.md.
  Owned/schema-validated packet and internal texels,11combined tests. Retained
  2domains +/-7.2m vs .1m target: no useful admission. Need correlated remainder,
  not raised limits. No app import/GPU/FPS acceptance; worker completed.
- Whole-triangle real-reference enclosure added, no application import:
  docs/triangle-reference-enclosure-2026-11-16.md.6focused tests; saved16triangles
  yield14unknown single-cell/2bounded,0fieldqueries. Not actual-crossing proof or
  interpolation/Math.atan2/WGSL/root/FPS admission. Need full residual bound next.
- Tile9 demand diagnostic completed ONCE: docs/partitioned-terrain-demand-2026-11-16.md.
  Same15625cap/rounds,16partial-round4 records,last64 actorWeight1/mask0, inside
  supports. No support-edge discontinuity/convergence proof.11focused tests pass.
  Next inspect source-cell-aligned geometry/error bounds, not budget/seed sweeps.
- Source-cell audit: existing reference coordinate helpers bound one affine ray,
  not whole triangles. |D|/4 alone excludes nonlinear projection/altitude error.
  Need whole-triangle real-reference enclosure first; Math.atan2/WGSL agreement,
  interpolation remainder and runtime admission remain separate.
- CPU shadow exact-input reuse isolated; ordinary integration REJECTED.
  Synthetic 30000tris static .7482->.1209ms, moving model .7572->1.0175ms (+34%).
  Character owner restored to original refit; 18 focused tests pass.
  Source/tests: engine/character/exact-shadow-refit-cache.mjs and
  tests/exact-shadow-refit-cache.test.mjs. No runtime speedup/overhead acceptance
  yet; no astronaut/runtime/FPS gain. Do not infer saved 7ms from cache hits.
- Actual bounded Chrome burst COMPLETED once: docs/fenced-browser-burst-result-2026-11-16.md.
  240submitted, LAST120aggregate receipt only; fullGPU39.3216ms/P9539.452672.
  Specular16.515ms (>40%), atmosphere8.323, primary6.160, Direct4.194, Glass2.621.
  CPU23.9ms, character9.8/BVH7.05 overlapping subsets. Render788x559/mono/full
  precision Earth, actor and requested reflections ready. Not raw-frame replay,
  paired speedup, clocks, ordinaryFPS or native acceptance. Do not repeat it.
- Partitioned CPU terrain: docs/partitioned-terrain-preparation-2026-11-16.md.
  One fixed4x4/same authenticated10km/v4/view-aware policy; 15tiles,52443calls,
  2685outputtris/8055holdouts. Tile9 hit15625share after4completed rounds/1062tris.
  All attempts charged against250000calls/32768triangle allowances;8rounds per
  tile explicitly128total allowance,47actual. No retries or share recycling.
  Most ready tiles offscreen;57triangles use .05m floor. NOT94%screen coverage.
  No seams/continuous/root/GPU/physics/FPS admission. Next diagnose missing9,
  then prove seam/view publication and actual coverage/cost; no cap/seed sweep.

## Current Implementation
- Progressive/emitter core publication: docs/progressive-emitter-publication-2026-11-16.md.
  Opt-in only; immutable preview and atomic real-frame core+complete OFFfallback.
  Pending ON withholds light/lens, stereo/generated snapshot stable, abort drains.
- Browser boot cycle fixed: docs/progressive-emitter-browser-2026-11-16.md.
  Explicit loopback precision flags only. Never await core-dependent reflection
  warmup before first preview. Actual core transition verified, no speed claim.
- Existing16B sky producer combined: docs/progressive-emitter-sky-view-2026-11-16.md
  and progressive-emitter-sky-browser-2026-11-16.md. Actual producer/Direct run,
  optional reflections subsequently reached ready. No new shader/default flag.
- Actual renderer API export: docs/browser-preparation-api-2026-11-16.md.
 17module infos completed/1pipeline pending at capture, glassPrepare97.2075s API
  versus validation<100ms;0evictions/peakbuild1. Not isolated compiler CPU time.
- QA burst scheduler: docs/fenced-browser-gpu-burst-2026-11-16.md.
  Successful fence -> dedup microtask, non-submitted retrytimer/completionRAF.
  Pending-fence guard prevents externalRAF fork; source now gates readiness.
  Loaded test page predates readiness guards, but actual run awaited full readiness.

## Closed Candidates And Known Limits
- Normal-prefix GPU consumer COSTFAIL: docs/normal-prefix-consumer-protocol-2026-11-16.md.
  19admitted but both19pending;7passes median+12.5%/P95+12.727%. No repeat/activation.
- Glass split rejection recovered: docs/glass-solar-scene-validation-2026-10-30.md.
  Totalcompile107.951->110.823s, GPU42.795->43.745ms. Do not duplicate this split.
- Native cache rejection recovered: docs/native-cache-current-audit-2026-10-31.md.
  Load148ms vs driver-warm134ms, no extra NVIDIA benefit; unsafe blobs local-only,
  Vulkan-only. Probe BUILD53.05s only this continuation; NO renewed GPU trial.
- Before a NEW candidate use tools/research-gate-preflight.mjs with specific terms.
  No-hit is not novelty proof; recover missing reports from Git, not a new trial.
- Terrain prior whole-tile failures: docs/terrain-refinement-demand-2026-11-16.md
  and terrain-view-publication-2026-11-16.md. Root fallback dominates old fullRHI.
  New partial CPU tiles do not overturn root/image/FPS acceptance requirements.

## Runtime And Safety Boundaries
QA Chrome browser3/tab1570327630 is now in MENU on sourceHTTPS4196, user-approved.
Other tabs unchanged; do not close Chrome or restart it.
Herschel01a1e357-01ba-7c60-b5a5-8724a6fdc112 RUNNING NEW tools/conforming-terrain-field-validation.mjs
and tests: original13training+3holdout per4664faces, recomputedviewlimits;
74624newqueries +64317prior=138941<=250000. Synthetic only until review;
NO actualfixture run/GPU/runtime/preparation authorized yet. Sourceerrorsfatal.
Submission01a1e52e-dd41-7100-9833-2f2fe35a90e0.
Reuse worker if needed. Cursor quota exhausted; no paid retries.
Do not rootbuild/package, overwrite dist, restartHTTPS4173 or alter other trees.
Research branch is not deployed; last recorded selected production82f9d7d6c.
No redundant deploy/Telegram checks. New diagnostics are CPU/QA evidence only.
Never blanket-stage unrelated logs/artifacts. Canonical skills/public manual
must accompany mechanism changes; refresh only relevant personal skills.
