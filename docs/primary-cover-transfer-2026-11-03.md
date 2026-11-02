# Primary Cover Worker Transfer

## Implementation

`engine/terrain/primary-planet-cover-packet.mjs` packs only genuinely owned
primary covers into four transferable streams (positions, bodyHigh, bodyLow,
indices). The distinct schema deliberately has no universal ray-scene ABI.
The receiver checks source generation, radius, frozen requested views, grid,
pixel and leaf budgets, complete balanced topology, contiguous stream ranges,
exact stitched-grid counts, independent backing buffers and finite data.
Limits are 512 chunks and 64 MiB. Typed upload bytes remain mutable; this is
an internal ownership boundary, not a hostile-input security certificate.

`env/browser/planet-mesh-scene-worker.mjs` cooks `primary-cover` through its
existing resident geographic source. `planet-mesh-scene-port.mjs` exposes
`preparePrimary`; the existing residency `requestPlan({primaryGeometry:true})`
uses the same CPU slot, cancellation, coalescing and source lease as other work.
The mode is part of demand identity. A metadata-only response cannot satisfy
a geometry demand. Plans never commit universal GPU scene state.

Both owned and restored covers carry an explicit primary-only kind. Universal
ray-scene creation and restoration reject them: a view-selected mesh cannot
silently become shadow/reflection/physics authority. Admission, visibility and
normal certification flags remain false.

## Actual Transfer Evidence

`tools/check-primary-cover-worker.mjs` runs the actual browser facade and worker
body through Node worker_threads, using authentic prepared ETOPO/fine/GLO30 data.
Its RHI is a synthetic transaction recorder, not a GPU device.

One worker receives the source once, then receives zero source buffers for the
primary request. It returns exactly four buffers and the sender detaches them.
489 meshes occupy 8,431,356 bytes. All four stream hashes exactly match the
archived WebGPU-validated selected cover in
`docs/evidence/primary-view-cover-2026-11-03/`. The active universal generation
is unchanged; the sole prepare/commit belongs to the initial coarse scene.
Disposal terminates the worker once. Final raw report is retained alongside
this receipt under `docs/evidence/primary-cover-transfer-2026-11-03/`.

This exact-byte correspondence is not a fresh GPU execution, full game image,
performance measurement, default admission or deployment.

## Checks And Limits

```text
node --test tests/primary-planet-cover-packet.test.mjs tests/relief-cohorts-observer.test.mjs tests/owned-primary-planet-cover.test.mjs
node tools/check-primary-cover-worker.mjs ../single-point-cohorts-main <new-report.json>
npm test
```

The first full run exposed an existing test race: two event-loop turns did not
guarantee WebCrypto digest completion. Tests now explicitly resolve controlled
digests and await the real digest promise; production observer semantics and
hash checks are unchanged.

Final full suite: 3,674 tests, 3,616 passed, 58 skipped, zero failures in
43.898 seconds. Browser worker bundling is checked separately without writing
an application build. Parfit independently reviewed the next integration sites;
no additional model executor or GPU process was launched by that review.

Concrete next sites: the browser app currently calls only request/publish;
`rhi/webgpu.js` drawView can encode the owned seed before trace. Seed output is
geometry only, not the four-target primary G-buffer. A trace-only seed variant
must replace only the gravity-body candidate in `ray-scene.js`, retaining
nearest-object competition, water and `storePrimaryHit`. Keep the canonical
source-normal evaluation because normalsCertified is false. The exact source,
body-relative view, viewport, physical FOV and jitter must match; missing or
invalid seed pixels execute the canonical body query rather than claiming sky.

Next: primary-only RHI resource/consumer with complete canonical fallback and
source/view/projection/jitter/mono-stereo validity, then actual shaded game and
matched full-frame cost. The game view loop does not yet request this payload.
Everest still exceeds the fixed 512-leaf budget; no limit was relaxed here.
