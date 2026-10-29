# Local Terrain Coverage Certificate

## Status

CLOSED / REJECTED after actual same-artifact full-game pair. No ordinary,
native or public admission. Browser/RHI/manifest/index QA wiring was removed,
restoring those runtime sources exactly to fa079fb5. The sole transform now
lives in tools/candidates/local-terrain-cover-transform.js, loaded by its tools
wrapper, not ordinary shader discovery. Full goal
ACTIVE. Public remains5e765b6e; demo Earth frame cost and NVIDIA compilation
remain unsolved. This is not a repeat of rejected scalar-normal removal.

The earlier cache-only SkyFrame run is already terminal and superseded, as
recorded at the TOP of docs/sky-frame-producer-2026-10-28.md. During this slice
a diagnostic build was prepared before that terminal status was rechecked;
NO repeated cache-only GPU trial was started. Do not repeat it. Read decision
sections before reproduction sections, including when a newer artifact exists.

## Method And Proof Boundary

`tools/candidates/local-terrain-cover.mjs` transforms shared intersections only
when explicitly called by QA. Query the SAME aggregate local triangle hit first,
with unchanged minT/maxT/patch order/normal. A certificate may return that hit
immediately if its distance is strictly beyond the terrain floor and ONE valid
resident patch owns the CLOSED interval[0.01,localT].

Every admitted body root before/equal localT is then masked by that patch; every
later root loses to the local hit. This covers both independent sphere roots
and the existing single-return global-root policy. The covering patch need not
be the one producing the local hit. Two different endpoint patches do NOT prove
coverage: XZ footprint and positive body-centered hemisphere must belong to the
same patch. Both are convex in exact arithmetic.

The implementation uses strict interior endpoints with deliberately generous
f32 roundoff margins, rejects unbounded/nonfinite coordinates and malformed
basis lengths, and otherwise falls back to the original entire body algorithm.
No root formula/mask/triangle/material/sample/ABI or quality setting changes.
`localT<=0.01` deliberately falls back; no reversed-interval inference.

Codex Archimedes independently traced selection/masking and found no logical
counterexample UNDER these conditions. Numeric margin implementation was NOT
reviewed by that worker; this is a source proof boundary, not universal f32
certification. Worker completed and closed. Boundary/rotated/large-coordinate
adversarial cases and full normal/material image acceptance remain required.

## Executed Gates

- Focused5PASS, including actual Naga of numeric fixture and12 shared dry/wet,
  clear/global Glass/Direct/Specular modules. Default shader sources untouched.
- Actual GPU:12376 finite bit-identical scalar distances across14 synthetic
  sphere/global, flat/ridged v1/v2 packet scenarios. Instrumentation at the actual
  shell-search entry records610 fewer calls; no increased call count/errors.
  It is not a timed speedup or actual DEM imagery test.
- Forcing the coverage certificate true fails on sphere-valley case15, proving
  that unconditional local-first elision is unsafe and detected by the gate.
- Initial runner inherited an irrelevant visibilityComparisons JSON label from
  the preceding test: ignore that label in gpu-initial.txt. This fixture checks
  distances and shell-search counts, NOT separate visibility decisions. Current
  stager removes that misleading field and uses dedicated fixture/page names.
- Full worktree Node suite2371PASS/33skip/2404total,0fail,52.153s. Opt-in Naga
  executed separately above. All test processes terminal.

Reproduce only for changed candidate validation:
`node tools/stage-local-terrain-cover.mjs`, then existing HTTPS4173
`/tests/local-terrain-cover-gpu.html`. Negative controls `?mutate=cover` and
`?omit=1`. Raw results: evidence/local-terrain-cover-2026-10-29.

## Historical Next Gate (Superseded By Completed Pair)

Validate adversarial packet boundaries and the normal-bearing production trace,
then admit a loopback-only candidate into the current fixed game QA with shared
source/dispatch contracts. Compare full demanded readiness, source provenance,
image/errors and total GPU cost ON/OFF in the SAME artifact/settings/view,
including certificate overhead on misses and space. Do not claim FPS from
query counts, Naga, a build, or background RAF. No new broad architecture work.

## Explicit QA Host Admission

The exact same transform now lives in shared
`shaders/webgpu/ray-local-terrain-cover.js`; the tools wrapper loads it rather
than maintaining a duplicate algorithm. Manifest `localTerrainCover=true`
transforms the intersections chunk before pruning for both plain and staged
consumers. Explicit false/default are byte-identical in all checked families;
world-free admission is rejected. No pass/buffer/layout/dispatch change.

Browser RHI and compiler forward one capability to all source builders; the
app admits it ONLY under existing loopback precisionQA plus framePerf and
world geometry. Ordinary/local/public selections remain OFF. Native host
admission is unchanged, not a native runtime acceptance claim.

Seven focused tests pass with actual13Naga modules; full worktree suite now
2373PASS/33skip/2406total,0fail,53.612s. Four initial full-suite failures were
stale exact-source forwarding assertions and an extracted compiler mock's
missing localTerrainCover variable; corrected without weakening those gates.
Assembly/name validator passes separately. Diagnostic build117.9s PASS,
app.5ac69af3fa/revisionfa079fb5 DIRTY includes preserved unrelated WIP and is NOT
a clean release artifact. Only later source tests changed, not its renderer.

Actual same-tab full Earth QA ON run has started; image/errors/full readiness
and bounded total-GPU measurements remain PENDING the same live compiler.
Do not restart because of an observation timeout or promote from source tests.

ON now completed full readiness/image/errors[]/normal menu return. Same-bundle
240-frame bounded GPU report:43.974656ms median/45.678592ms p95, Trace6.488064ms,
DirectPrepare14.352384ms, Atmosphere11.141120ms, no query truncation. During
the burst RTX3060Ti reported P0/1890MHz graphics/7001MHz memory/67%/127.73W.
This is NOT a demonstrated improvement or foreground FPS. Control OFF is now
started in the SAME app.5ac69af3fa artifact/settings/view and must complete.
Cold ON stages still take minutes; this does not fix startup.

Extended actual GPU gate now covers20 scenarios/908rays=18160bit-exact finite
distances, including rotated patch bases, opposite hemisphere, disjoint atlas
patches, footprint edges and large coordinates. No query count increased;
opposite-hemisphere packets skip no searches. Raw gpu-adversarial.txt.
This still is not an exhaustive f32-domain proof or normal-bearing image oracle.

Cursor non-model status/models checks passed before one bounded read-only
numeric-margin review dispatch3f2a57b9. It TIMED_OUT183.779s, no edits/violations,
297progress events but0result/empty final output. No completed reviewer verdict
and no paid retry. Its auth health does not prove executor reliability.

## Final Game Decision

The SAME app.5ac69af3fa, fixed daylight/view/objects/data,1577x1221 viewport
and240submitted GPU frames per variant completed. No errors or query truncation;
both normal menu exits worked. OFF43.384832ms median/p9544.9708032 versus
ON43.974656ms/p9545.678592: no whole-frame improvement (~1.36% worse in this
pair). Clocks differ slightly: OFF1905MHz versus ON1890MHz, both P0/7001MHz.
This is not a statistically established universal slowdown, but certainly not
a demonstrated demo win. Trace improves7.045120->6.488064ms while DirectPrepare
regresses13.631488->14.352384ms; Atmosphere11.075584->11.141120ms is unchanged.
The main remaining atmosphere cost is not solved by this coverage certificate.

Static ROI[0,180,870,850],2218500decoded JPEG RGB components excluding overlays
is exactly identical. This is regional image smoke evidence, not exhaustive
lighting or normal correctness. The shader-only scalar/geometry gates remain
scoped above. No space benchmark is needed to reject a candidate that already
fails the target ground cost gate. Do not repeat this pair.

Raw game-on/off-burst.json, images, compiler/errors and game-comparison.json
retain evidence. After withdrawing host admission26focused tests pass with
actual Naga (no skips); final full suite2372PASS/33skip/2405total,0fail,48.403s.
Observed ON/OFF compile stages also give no startup benefit: DirectPrepare
73.925/41.438s, GlassPrepare114.935/71.830s, GlassSolar148.189/107.980s,
SpecularSolar145.110/102.692s (cache uncontrolled, not universal ratios).
Local4173 is restored to clean5e765b6e/dirty=false;
the diagnostic dist is archived under .air-agents/dist-local-cover-pair-5ac69af3fa.
Public/menu unchanged, all compiler/worker/test jobs terminal, no new server.

Next bounded startup target is existing device/pipeline lifetime, not another
closed math candidate: rhi/webgpu.js requests a new device for each scene and
destroys it on successful disposal/constructor rejection; Pro compilePromises
are owner-local. A cache must prove compatible feature/layout/source keys,
device-loss eviction, no stale owner/resource reuse, bounded memory and zero
menu submissions. This is a source finding/next gate, NOT an implemented cache
or promise that browsers expose persistent compiled binaries.
