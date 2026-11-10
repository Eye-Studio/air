# Planet Photo Worker Release

Runtime `9d1f8d7a09dd9322659c51d841b6f534c868b9b5` is delivered.
Deploy run42922897951 completed successfully. Independent trusted HTTPS checks
verify this exact clean revision on airengine.tech and192.168.2.80:4173, both
entry pages, six JS/CSS bundles including the Worker, and four required UI assets.
Worker JavaScript MIME and actual content hashes pass; no TLS bypass was used.

## Implementation

`env/browser/planet-detail-imagery.mjs` sends fresh pixel snapshots to
`planet-detail-compositor-port.mjs`; resident ImageBitmaps remain cache-owned.
`planet-detail-compositor-worker.mjs` executes the unchanged shared geographic
compositor with the original16-row latitude arithmetic. It preserves linear-light
straight alpha, layer ordering, feathering, resolution and output pixel values.
Maximum4parent+8detail512px snapshots and1024px output, one pending publication.
All completion/error/abort/30s-deadline paths terminate and remove listeners.
Worker failures propagate; only hosts without Worker keep cooperative fallback.

The build emits content-addressed planet-detail-worker.a5ff1d0fe8.js (7629B),
injects its root URL into the main ESM bundle and declares workers.planetDetail
in build-info.json. Release verification checks worker bytes and JS MIME.
No WGSL, geometry, physical solver or native renderer code changed.

## Evidence And Limits

Selected full Node suite3595total:3538pass,57skip,0fail in61.112s. Skips include
unavailable local Naga/native hosts. Build960eb88cb passed152.9s; subsequent
MIME-only gate14tests pass. Independent review found no concrete issue and
ran47focused tests. CI builds the final9d1f8d7a0 source and passes public delivery.

Actual compiled Worker via Node worker_threads adapter matches all original
1024x1024 CPU output hashes for0/4/8detail layers. Main submission0.4-0.8ms;
154-321ms worker wall, main event-loop heartbeat continues. This is NOT browser
FPS proof: readback/upload/mips, live streaming and browser scheduling excluded.
The reported roughly3FPS Rocket frame remains OPEN. Separate fixed512x320 GPU
direction sweep isolates greater primary-ray cost near the horizon, not a fix.
No browser/tab manipulation or browser-policy workaround occurred.

Receipts: docs/evidence/planet-photo-worker-release-20261111/ (deploy,
public-delivery, local-delivery, copied-files). Local mirror installed13already
verified public files: immutable bundles/assets first, both HTML pages next,
build identity last. Prior immutable files retained; server not restarted.
Detailed source/raw GPU/CPU evidence is tracked on research branch
codex/packed-light-shadow-release at4334dcb1e; not all research candidates ship.
