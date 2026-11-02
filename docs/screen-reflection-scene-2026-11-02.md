# Screen Reflection Geometry: Scene Cost Rejected

## Decision

The compact opaque Earth SSR candidate is CLOSED for this measured workload.
Do not publish, enable by default, rerun an unchanged pair, or rescue it by
changing resolution, march counts or declared quality/cost thresholds.
This does not reject every SSR use case. Different caller coverage requires a
materially new method/workload and its own acceptance, not a renamed retry.

Implementation and QA are on codex/screen-reflection-geometry-20261102, based
on public runtime4d133dcc. These implementation paths are BRANCH-ONLY, not
implied present on main: shaders/webgpu/screen-reflection-geometry.mjs,
tests/helpers/frame-source-variant.mjs, screen-scene-candidate.mjs and the
screen-reflection-scene HTML/staging tool. Implementationdd409bd1 and completed scene/QA commit0ba6644a;
this receipt records the later actual scene trial. Production remains unchanged.

## Actual Scene And Source

Same existing Chrome3/tab1570325110, trusted local HTTPS4173, accepted
app6fbe153e23 (not the experimental app build), fixed Earth788x559:
qa=planet-shadows, framePerf=1, gpuPassPerf=1, gpuBurst=1,
gpuBurstStart=manual, reliefSourceCohorts=1, reliefPointPair=adaptive,
aerialAuto=1, scene=earth. No new tab/server/native window.

Five actual Specular stage sources must match the generated original profile
before any candidate compilation. Only Expand changes: original
20d09b88ef194f6bcb3cc01e23bfb43b00605b15f758fbe2327984d64ba6b1de,
candidate8ae6f18e19912bd5c9b05a1b4271d996155eb07bd30b868f997503105c93cf24.
Actual original bind-group layouts reused; candidate dispatched successfully.
All other pipeline identities/roles/target dimensions remain unchanged. A
proxy never mutates the live bank. Full trace/direct/glass/specular/atmosphere/
output plan required; glossy/indirect, partial views or deferred output reject.

## Image And Geometry Evidence

Same-view original/original: all EIGHT fields raw-bit exact, invalid0.
World targets, snapshot textures and readbacks independently poisoned before
each arm. Fields: pre-atmosphere HDR, atmosphere, primary rgba32float, albedo,
material, auxiliary UV, direct lighting, exposure-scaled linear sceneOut.
Actual same-view dispatch is used, not a second public drawView/view slot.

Original/candidate fixed-view comparison passes the previously declared gates.
709 changed words total; primary/material/UV/direct inputs unchanged, invalid0.
Scene displayTransfer RGB differences236/1,321,476components:
mean1.833806683e-8, RMS1.414281371e-6, max0.000209350705, p99.9=0.
Alpha remains raw exact; raw HDR checked before tone-map sanitization.
This is BEFORE late actor/post/history, not a final-display or moving-view gate.
Changed/moving views were not pursued after the cost rejection.

Independent diagnostic recomputes ACTUAL Prepare eligibility and screen hits
from the same G-buffer/scene bindings; accepted hits are compared to canonical
world tracing. skipped416710, eligible23782, accepted204, fallback23578,
wrong-world-class0, invalid0. Reuse only0.858% of eligible rays.
Maximum secondary-distance error0.00153348 pixel footprints; mean0.00003772.
Diagnostic source82ff5559d61a13cc2b10020e4e06fd95e832613802672e98a3302de3d8de27c3.
This does not erase the known hidden-occluder counterexample of the method.

Final omitted-world control: all14,095,744channel words invalid/different,
negativeControl/detected=true and comparison pass=false. Original world is
restored after snapshots. The candidate then refuses activation; actual UI
reports "Latched failure; original remains active". Scoped console errors0.

## Cost Evidence

Three240-submission bursts; latest120 asynchronous GPU timestamp samples each.
The timing frames have ZERO comparison, fallback or diagnostic dispatches.
Mode metadata includes extra idle frames, not an invented exact counter.

| Mode | GPU Median ms | GPU p95 ms |
| --- | ---: | ---: |
| Original before | 38.404096 | 49.283072 |
| Candidate | 44.466176 | 55.7088768 |
| Original after | 38.240256 | 49.3584384 |

Candidate15.785%/16.281% SLOWER vs both controls; p95 13.039%/12.866% worse.
Predeclared >=5% median improvement and <=5% p95 regression gates BOTH FAIL.
Screen lookup/fallback overhead outweighs the very small world-query reuse.
These bounded GPU times are NOT foreground FPS, native/VR or Mac measurements.
Raw structured reports/source attestations/executed shaders are retained under
docs/evidence/screen-reflection-scene-2026-11-02. Analyze independently:
node tools/analyze-screen-reflection-cost.mjs <evidence-folder>.

## QA Ownership Fixes And Checks

Independent Confucius review found four QA issues before timing: comparison
counter reset could issue an unsolicited diagnostic after setMode; geometry
failures did not latch; Promise.all could release a flight while the other
map was pending; synchronous encoding failures could leak allocations.
All fixed before the three cost captures. diagnosticFrames=0 is attested in
every timing snapshot. Quality captures preceded these lifecycle fixes but
used the identical renderer, copy, diagnostic and analysis shaders/policies.
Do not claim those old captures exercised every final cleanup path.

22 independent lifecycle regressions and10 metric adversaries pass.
Full bounded suite2933tests/2907PASS26skip0fail; separate cost analyzer2PASS.
No Cargo/native shared-output writes ran concurrently with that full suite.
Game source/default shader outputs did not change in this continuation; no
new game build/deployment was necessary for these QA-only changes.

All own jobs finished; worker closed. Existing browser returned to public
GROUND menu. The full performance/platform/game/geo/water/VR/rocket goal stays
OPEN. Next useful work targets actual world geometry/Solar query cost; do not
spend another cycle tuning this low-coverage screen-search trial.
