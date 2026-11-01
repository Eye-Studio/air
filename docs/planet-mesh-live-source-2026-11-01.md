# Live Accepted-Source Planet Mesh

## Implementation

Research successor to the aggregate-resource and body-adapter receipts. Ordinary
production remains unchanged. Loopback Earth opt-in `framePerf=1&planetMesh=1`
now uses the scene's accepted surface after actor/camera relief publication,
not an authored standalone height fixture. It keeps the full/legacy shader
source and turns off the incompatible aerial/directional variants.

- `engine/terrain/relief-mesh-source.mjs` snapshots/restores canonical v1 global
  and fine, v2 dual fine, v3 point and v4 actor/camera compositions. Constructors
  expose on-demand snapshots; restore reuses the existing constructors and
  composers, not another sampler or f32 GPU-frame inverse. Preserve f64 point
  origin/step, seam/pole rules and moat. Strict depth/node/<64MiB limits, owned
  bytes and radius identity. No extra retained tile/point byte copy by default.
- `engine/terrain/planet-mesh-scene-residency.mjs` owns one real cook, latest
  pending demand, source snapshot cache and explicit frame-boundary preparation/
  commit. Same source/LOD requests do no snapshot or BLAS work. Abort drains real
  work; stale results retire, errors require explicit retry. Source/radius changes
  invalidate current geometry. A failed commit rolls back; malformed disposable
  preparations also retire rather than leak.
- `env/browser/planet-mesh-scene-{port,worker}.mjs` supplies the lazy worker.
  Retain one restored source there, reference it for LOD-only cooks, transfer
  cooked BLAS once, restore only hierarchy/frame ownership on the host. Worker
  failure requires a fresh snapshot on explicit retry. Terminate before draining
  scene owner teardown. No import-time Worker/GPU creation.
- `engine/terrain/planet-mesh-ray-scene.mjs` exports transferable packets and
  rehydrates validated packed trees without rebuilding BLAS. Preserve f64
  anchors. Finite data, contiguous ranges, escape topology, leaf uniqueness and
  node/triangle enclosure are checked; public data adoption remains explicit.
- `rhi/webgpu.js`: source publication takes priority, closes a pending mesh
  transaction and drains its actual fence before acquiring the relief owner.
  A late callback never commits. Existing low-level mutual-exclusion rules stay.
- `env/browser/app.js`: owns scene lifetime, accepted-source demand, commit and
  accumulation reset, status and retry. The ordinary no-mesh teardown timing is
  retained. Near-field geometry LOD uses camera proximity/clearance, not aim hit.
- `tools/build.mjs` emits a content-hashed worker and injects its URL in the
  module bundle. Private stager copies four authenticated built assets without
  replacing root HTML or starting a server. Its explicit `--source` mode is
  minified current-source QA, NOT an obfuscated production build or public gate.

## Actual Browser Findings

Existing Chrome3/tab1570325110 and HTTPS4173 only. First built candidate reached
the ordinary Earth/Jolt/real photo sources but remained in preview. At 251
submitted frames it showed mesh generation196, never active: the aim-hit LOD
demand thrashed. Preserved `first-live-state.txt`/`first-live.png` are FAILURE
evidence, not successful game rendering. GPU errors were empty.

Correction: near a surface, use camera geodetic position and field clearance
for geometry focus AND footprint. Rotation/idle aim must not recook the planet
around the changing centre-ray hit. Far views retain their actual view interest.
Source/LOD counters are visible so a generation storm is observable.

Private current-source successor `planet-mesh-live-view-20261101` reached
`active / planet-mesh-2 / source1 / cook2` at frame40 with errors[]. The actual
scene-buffer transaction, worker transfer and primary shader path are now
joined. This is still PREVIEW while canonical core/reflections compile, NOT
full image/HDR/FPS acceptance. Observed RAF~1Hz and unstable loaded-GPU times
are not foreground FPS or a controlled performance comparison.

Later `active-state.txt`/`active.png` show frame437, source1/cook8, with the
same LOD cell still active on a later read. `active-errors.json` is empty.
Subsequently the visible status reached canonical core ready; optional
reflections were still compiling (`compile-live.json`). This is not an all-ready
render or final quality gate. Source-stage and final production bundle hashes
are distinct and are not interchangeable FPS baselines.

First-run console also confirms continued unacceptable compile time: Direct
Solar visibility80.235s, Solar lighting23.639s, specularExpand36.750s. The body
adapter keeps heavy canonical fallback in the source; standalone query compile
time does not predict these complete production pipelines. Preserve this
counterexample. Menu retirement actually completed and released device1 before
the next run; an observation timeout during landing navigation was not a crash
or permission to restart Chrome. No new tab/server/native game instance.

`core-state.txt`/`core.png` subsequently show core ready at frame879, still
source1/cook8 and the same cell. Whole GPU median85.62ms in that loaded,
1Hz-scheduled observation, NOT an accepted performance improvement. Optional
transmission/reflections were incomplete. Second-run specularLighting took
91.996s; specularSolarLighting was actually compiling at the last observation.
No errors appear in the preserved compile log. Reuse this live tab/session;
do not restart that pipeline because a state read times out.

## Checks And Remaining Gates

`docs/evidence/planet-mesh-live-source-2026-11-01/` retains built/source staging
hashes, initial/final check logs and browser evidence. Source roundtrip tests are
exact CPU samples/GPU packets; mock transport tests execute actual worker code
but do not certify real Worker timing. Existing code tests remain distinct from
the actual active-scene evidence above.

Initial full suite had four failures: two stale source contracts, an extracted
RHI scope missing the false aggregate default, and a real ordinary-teardown
timing regression (fixed by keeping its old no-mesh branch). Later retry harness
needed the new null mesh slot; a mesh-only failure now exposes the retry button,
including falsy errors. Negative logs retained; do not count them as clean runs.

Final full suite: 3277 tests, 3245 pass, 32 skip, zero failures, 101.436s.
Final production build after source edits: 151.3s, app.aded85bbf9.js /
character.13a0905650.js; actual current-source QA uses app.58099859ae.js with
the same character bundle. Assembly and native offline check pass (52 existing
warnings). No Cargo generation ran concurrently with this final Node suite.

Next cost experiment must compare header0 canonical fallback versus active mesh
inside ONE compiled scene with identical resources/settings, using a visible
QA control, not two uncached launches or injected hidden renderer calls. Wait
for the already-started reflection pipeline; do not restart on observation
timeout. Full GPU/geometry/moving-HDR gates precede any ordinary/public adoption.

Open: stable moving views/LOD coverage, approximation against composed field,
full ready primary/secondary HDR, mask-fallback cost, useful whole-frame GPU A/B,
fast NVIDIA compilation, native owner and public release. Current mesh topology
is not a field-error certificate; flat face normals need visual review. Neither
active status nor passing tests establishes better game FPS. Do not repeat the
old 102-ray fixture or the now-closed source-transfer tests as the next milestone.
