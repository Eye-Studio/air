# Generation-Owned Planet Mesh Preparation

## Implementation

Previous checkpoint1a83817b completed the adaptive geometry numeric/component
gate. It did NOT authorize putting its313ms far cook into a render frame.
This successor implements actual asynchronous ownership, not another unchanged
GPU/cube-density trial and not an ordinary primary-renderer replacement.

`engine/terrain/planet-mesh-residency.mjs` is a host-independent latest-demand
owner around `cook(request,{signal})`. It has one actual running job and one
replaceable pending snapshot. Cancellation does not pretend work has finished:
the next job starts only after the previous promise settles. Superseded results
and failures cannot publish into the current generation/domain. Request identity
contains radius, generation, rectangle, error and work budgets, source schema/
coordinates and byte-exact owned samples. Changed bytes cannot silently coalesce
under an unchanged label. Plain CPU payloads do not pretend to own GPU resources.

`request()` snapshots/scans/compares up to8MiB: call it on actual source/LOD-domain
changes, NOT per render frame. `getReady()` and `getStatus()` do no source scan.
Errors latch per current demand and retry is explicit. `dispose()` clears queued
work, prohibits late publication and drains an ignored cancellation. Injected
ports must not run the synchronous cooker on the rendering thread.

`env/browser/planet-mesh-worker-port.mjs` supplies the real lazy module worker
in `env/browser/planet-mesh-worker.mjs`. One worker is reused; at most one cook
is active. The port transfers a separate source copy, preserving the caller's
snapshot for identity/retry, then transfers owned typed mesh buffers back.
Aborted jobs drain before rejection; worker faults terminate it without automatic
recreation/retry. Explicit subsequent work may create a replacement. Disposal
terminates the worker, rejects outstanding work and is idempotent. Imports have
no Worker/IO side effects. Only this browser adapter chooses Web Worker; native
can supply another cook port without duplicating geometry/domain policy.
`createBrowserPlanetMeshResidency()` composes transport and shared owner. It
terminates the transport BEFORE awaiting owner drain; a silent worker cannot
hold menu teardown forever. A dedicated mock-silent-worker test verifies this
ordering. This facade was added after the actual browser port/owner gate below;
do not claim its final source was separately browser-executed.

`rhi/planet-mesh-seed-pass.mjs` now has bounded uploaded generations
(`maxMeshes`, default128) and `releaseMesh(handle)`. A released handle cannot
encode; repeated release does not double-destroy. Call release/dispose only
after submitted GPU work retires or unsubmitted encoders are discarded. The
owner does NOT itself prove queue retirement. Kernel/bindings/math unchanged.
This lifecycle extension has mock-resource tests, not a new GPU lifecycle claim.

## Actual Browser Evidence

`tests/planet-mesh-worker-browser.html` executed in the existing Chrome tab,
with actual Copernicus513 source bytes and the real module worker, no GPU device
or game scene. Tools stage the exact shared/browser closure, not a replacement
implementation. One worker completed three ordered jobs: obsolete far, current
near, current far. The obsolete generation was never returned as current.
Immediately after switching near->far, `getReady()` returned null, not near data.
Current near/far positions and indices matched the previously measured adaptive
GPU fixture byte-for-byte. Final owner stateclosed; errors0. No scene/FPS claim.
Position-bound metadata differs by about3.1e-10m for far across Node/Chrome;
mesh bytes agree. The allowance was already documented as heuristic f64, not
cross-runtime transcendental certification.

Raw report, independently analyzed expected identities and complete staged
source/point input live in `docs/evidence/planet-mesh-worker-2026-11-01/`.
Analyzer reconstructs expected real source/mesh provenance through authenticated
loaders, not by trusting the report's PASS string or a user-supplied manifest.
Counterexample tests corrupt source, output hashes/counts, job ordering,
cancellation/disposal controls and errors. This remains observed worker
ownership evidence, not a cryptographic proof that any arbitrary report ran.

Broad suite2857tests:2831PASS/0fail/26skip/79.900s. After that run the browser
disposal facade and one test were added: final focused owner/port/analyzer
14PASS. Seed RHI tests6PASS/one optional Naga skip in the focused resource run
(kernel unchanged). Assembly PASS; native offline check PASS.35s/52warnings.
Native check is not worker scheduling or executable feature parity.
Candidate build PASS112.8s, revision1a83817b plus local changes,
app28d77996ef/character1b9d9fe04d/stylesbe87a848e6. Not a clean release or
public deployment; ordinary local HTTPS files remain the published f5c14.

Independent Codex worker supplied the shared owner and eight race/identity/
snapshot/failure/disposal tests. Coordinator supplied browser adapter, real
worker fixture, analyzer and GPU-resource release contract/tests. Existing paid
Cursor executor breaker retained; no retry or extra agents spawned.

## Integration Gate Still Open

No ordinary app imports/defaults or primary WGSL changed. The game still uses
its canonical gravity-body intersection. Do not claim improved planet FPS or
deploy this component-only checkpoint as a completed performance fix.

The primary seam is `shaders/webgpu/ray-primary-entry.js::traceMain`, calling
`traceScene`; canonical body evaluation is in
`shaders/webgpu/ray-scene.js::traceOpaqueSceneResult`. A raster hit alone does
NOT prove no earlier outside-domain terrain occludes it. The current position
bound also does not certify grazing ray distance or normal equivalence. Next
gate must establish conservative coverage/first-hit qualification and preserve
canonical fallback, then execute actual primary/HDR/whole-frame comparison.
Generation/camera/AA/stereo identity must match the specific encoded frame.
No rerun of already complete standalone raster/error/worker gates unchanged.

Independent next-gate review identifies a possible sufficient ideal-geometric
condition: signed radial field decreases along the WHOLE relevant ray prefix
when inward radial component exceeds local height-gradient bound times ray
tangential component, with positive margin. Bound all traversed source cells,
not only endpoint samples; certify pure weight1 membership over the whole
prefix through a real sign-changing bracket. Outside/actor-mask/v4 blends must
fall back. Camera-relative GPU rationalized altitude and stored-f32 point axes/
meridian/atan2 mapping are not automatically this ideal spherical field.
Strict monotonicity also does not establish the canonical root routine's
tolerance-band first-return bits. Next diagnostic must compare authentic rays,
stored frames, segment coverage, derivative margins, real bracket signs and
canonical first returns (plus steep/grazing/rebase/boundary/v4 controls) before
admitting any primary shortcut. This review is not a completed numeric proof.

```text
node tools/planet-mesh-worker-fixture.mjs stage <served-test-dir>
node tools/planet-mesh-worker-fixture.mjs analyze <raw-browser-report.json>
node --test tests/planet-mesh-residency.test.mjs tests/planet-mesh-worker-port.test.mjs tests/planet-mesh-worker-analysis.test.mjs tests/planet-mesh-seed-pass.test.mjs
```
