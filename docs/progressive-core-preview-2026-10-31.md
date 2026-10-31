# Preview-first Core Preparation

## Scope And Status
This is a new startup scheduling path, NOT another Glass-demand, LUT or
masked-quad trial. Prior primary-Glass admission improved fixed Earth but
regressed active-ring Orbit, and stays defaultOFF. Ordinary public core still
waits for Direct/atmosphere before its first presentation. The new candidate
separates first visible geometry from canonical shading; it does not claim
faster canonical shader compilation, foreground FPS, or final visual quality.

Candidate source `eb40ec36bbd4abc025a18e2ef5bb8d8ac47df47e`, child of clean4bd6,
is isolated at `.air-agents/release-validation/progressive-core-main`.
2166 non-asset source blobs verified against its Git tree; normal ROOT HEAD
and index preserved. Existing local server/artifact is not yet replaced.
Clean full suite/build are currently running as one job, exec1606; no GPU
acceptance or deployment yet. Research predecessor suite2793total/2753PASS/
0fail/40skips predates the final guard/status tests and is not the clean gate.

## Method And Contracts
- `shaders/webgpu/ray-resolve-entry.js` and shared pass manifest define an
  explicit `previewMain`. It writes stored primary albedo (zero RGB for MISS)
  and canonical packed metric-distance alpha to every covered fxColor pixel.
  It is NOT physical lighting, photo-material appearance or glass transport.
- Selected preview WGSL6697B, SHA256
  `f4718694dccc616be1c64eff301af3ee28f061026c8bf451590bca0737daa67a`.
  Actual Naga and selected-dependency tests pass; no Direct/intersection/
  atmosphere functions or litColor loads survive. Default pass orders unchanged.
- Existing trace retains all world/ring/water/relief geometry and original
  per-eye view mapping. It still must compile and receive actual scene data.
  This method cannot promise a one-second first frame on every GPU.
- `rhi/progressive-core.mjs` owns preview/compiling/prepared/ready/error/closed.
  Compiler completion only prepares; publication is an explicit frame-boundary
  operation. Stop rejects waiters and retains a drain handle for the same job;
  even falsey compilation rejection remains a failure.
- `rhi/webgpu-pro-pipelines.js` prepares trace/preview/output first. Canonical
  core and reflection compilation continue on the existing serial queue only
  after first submitted preview completes. DOF, lazy-cloud upgrade and cloud
  atmosphere demand wait on that same fence/readiness, not an independent queue.
- `rhi/webgpu.js` kicks preparation from the first queue completion callback,
  never waits for it in the frame path. It publishes before all eye draws,
  invalidates accumulation/motion and excludes preview from exposure metering.
  Generated-frame packets cannot publish core or masquerade as a real preview.
- `env/browser/app.js` forces real packet/views upstream while core is not
  ready, before presenter snapshots skipSceneRender. The scene-owned status
  module explicitly labels preview/failure and removes itself on abort.
- Browser experiment requires ordinary (not fixed precisionQA) loopback,
  framePerf=1 and progressiveCore=1. Default remains false. Native has shared
  preview source but NO preview scheduler/feature parity claim.

## Review And Verification
One reused Codex worker implemented the leaf and independently reviewed host
integration. Initial review found upstream framegen admission and cloud/DOF
fence bypasses; coordinator fixed them and added tests of real factory and
actual app admission expressions. No Cursor paid retry under the executor
breaker. Focused owner/host/status/view/binding/Naga checks pass. Assembly check
of default passes passed; that command alone does not validate new preview
(the builder test invokes Naga for it explicitly).

Required next gates: inspect the same clean test/build job to terminal, stage
exact clean bundles in the existing server, observe first preview BEFORE
canonical compilation, then canonical transition/history, image/console and
menu teardown. Keep first-preview time separate from canonical-ready time,
and label warm/uncached driver state honestly. No default/public promotion
until actual ordinary runtime acceptance; no scope reduction of original goal.

## Clean Build And Actual Ordinary First-frame Sequence
The single clean job1606 reached TERMINAL0:2517tests/2494PASS/0fail/23skip,
then build113.5s. Missing validator environment caused22extra Naga skips;
a separate bounded run1057 enabled the existing ROOT validator (no source
change) and reached TERMINAL0:2517total/2516PASS/0fail/1skip/52.817s.
Preview-specific Naga ran in both. These are build/CPU validation, not GPU cost.
Artifact dirtyfalse/app559bfc1daf/character a40691dcfa is staged exactly at
`/ground/progressive-core-runtime.html`; root artifact/assets unchanged.
Source candidate pushed to `codex/progressive-core-candidate-20261031`.

Actual existing Chrome tab1570325110, ordinary Earth selected from menu,
loopback framePerf+gpuPassPerf+progressiveCore=1. Started00:18:29.091UTC.
At an observation34.439s later,18scene frames had already been submitted,
the visible status explicitly said preview/core compiling, and GPU labels
included pro-trace/pro-preview/pro-output but NOT Direct or atmosphere.
This is an observed upper bound, NOT an exact first-present timestamp or a
matched cold-start benchmark. Saved later first-preview AX has39scene frames.
Trace/scene geometry was not disabled and geographical residency was active.

Actual logs: preview pipeline50ms, output134ms, both ready00:18:43.264;
DirectPrepare began00:18:45.690, AFTER the first-preview submission fence.
Canonical DirectCompose completed00:20:28.383; status subsequently became
canonical core ready and GPU timestamps included Direct/atmosphere. Same
scene/document, no reload. Reflections then continued separately (GlassPrepare
70.238s); this does NOT shorten their compilation or prove full-ready FPS.
Console errors were empty in preview, canonical-core and menu captures.

Visible preview is intentionally albedo-only; current ordinary initial camera
is obscured by close geometry. Canonical-core capture is night/dark with a very
close character and reflections still pending. Neither is final Earth art,
camera-placement or complete planetary quality acceptance. Do not present the
fallback/core-only picture as all-ready or claim the old spawn/texture defect
is fixed. Raw images/AX/logs: `progressive-core-*` under
`docs/evidence/planet-regression-isolation-2026-10-30`.

Menu exit was exercised during glassExpand compilation. Menu appeared normally,
the new status count became0, errors remained empty. Already-started driver
compilation cannot be cancelled; its exact retirement completion is not exposed
by these UI captures (absence of later logs is not terminal evidence).
No new scene/compiler was started to manufacture a shutdown proof.

Result: actual early-preview -> canonical-core publication and menu removal
observed; performance/cold-start, full reflection readiness/image, stereo,
device-loss, native scheduling and default/public promotion remain OPEN.
Default is still false; candidate push is NOT a deployment.
