# Local Terrain Coverage Certificate

## Status

Candidate only, not in ordinary shader discovery or public/main. Full goal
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

## Next Gate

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
