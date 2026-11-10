# Off-Thread Planet Photo Atlas

## Implementation

Research commitc04f59870; selected release960eb88cb plus MIME gate9d1f8d7a0.
Only browser photo
publication/build/verification changes, no renderer WGSL, physics, world geometry
or native changes. The ordinary Rocket3FPS report remains OPEN.

`env/browser/planet-detail-imagery.mjs::composePlanetDetail` reads fresh parent
and detail pixel snapshots, then sends them to
`planet-detail-compositor-port.mjs::composeDetailInWorker` when Worker exists.
Source ImageBitmaps remain cache-owned and are never transferred/closed here.
Only snapshot ArrayBuffers transfer; maximum4parents+8details at512square,
output at most1024square. Distinct whole fixed ArrayBuffers are required.

`planet-detail-compositor-worker.mjs::executeDetailComposite` uses the unchanged
shared `engine/world/imagery-composite.mjs`, with EXACT original16-row latitude
expressions/copy-back. Do not replace this with a monolithic atlas call: roundoff
can change sampling. Linear-light straight alpha, edge feathering, parent
coverage errors, layer order, source resolution and final RGBA remain unchanged.

One worker per pending publication; existing planet-imagery lifecycle bounds
concurrency. Cancellation preserves its exact reason and terminates the worker.
Success, error, malformed reply, messageerror and30s timeout all clean listeners,
timer and worker exactly once. No worker-failure retry/main-thread fallback.
Worker-unavailable hosts retain the existing cooperative16-row implementation.
Scene disposal/window change uses the existing job AbortSignal. Bitmap readback,
bitmap creation, upload and mip generation still belong to the browser host.

## Packaging

`tools/planet-detail-worker-build.mjs` bundles the actual module and shared pure
implementation into `planet-detail-worker.<sha256-prefix10>.js`. `tools/build.mjs`
injects its root-relative URL into the main ESM bundle; source/dev uses the
relative module URL. `build-info.json.workers.planetDetail` validates the one
allowlisted content-addressed filename. `verify-web-release.mjs` downloads and
checks actual bytes and JavaScript MIME, including missing/tampered-worker rejection. Deployment
path triggers include the new build helper. Legacy manifests remain supported.

## Verification And Limits

37 focused host/lifecycle/bundle/build-manifest/release tests pass, no skips.
Independent read-only review found no concrete issue and ran47 focused tests.
Actual production worker bundle executes its real message handler through a
Node worker_threads adapter; this is not browser Worker/CSP/MIME acceptance.

Full-size synthetic512px inputs/1024px output,0/4/8details: one warmup and three
measured publications each. Every resulting4MiB pixel hash equals the earlier
host CPU receipt. Main submission measured0.409-0.783ms; worker wall154-321ms.
Main event-loop heartbeat advanced10-21times per measured publication. Each
worker terminated once; all transferred snapshots detached as expected.
These prove off-thread execution in the adapter, NOT browser FPS improvement.
Snapshot creation, bitmap readback, upload/mips, browser scheduling and streaming
are excluded. Total CPU arithmetic has not been eliminated.

Raw sources, actual compiled bundle, all output hashes and timings are retained
in `docs/evidence/planet-imagery-worker-cpu-20261111/capture.json.gz`,16447B,
SHA256 `01d4cc2845051335317f37531fcabde211a719f8e91fc542b6f616ab1ec0bcf2`.
`tests/planet-imagery-worker-evidence.test.mjs` checks its identity and all prior
output hashes. Earlier CPU baseline: docs/rocket-view-and-imagery-cost-2026-11-11.md.

Selected full Node suite:3595total,3538pass,57skip,0fail,61.112s. Skipped cases
include unavailable local Naga/native validation hosts; no shader source changed.
Selected build960eb88cb passes152.9s after cached dataset verification, output
character.424f0fe5c9.js and planet-detail-worker.a5ff1d0fe8.js. The module actually
references that root Worker URL and contains no unresolved build token. Subsequent
MIME-only release-gate tests14pass in selected9d1f8d7a0. No runtime code changed
between these two commits. Deploy42922897951 SUCCESS, independent exact trusted
public/LAN bytes and worker MIME verified. Receipt:
docs/planet-photo-worker-release-2026-11-11.md. No duplicate deployment needed.
No ordinary browser image/FPS acceptance: approved browser tooling unavailable;
no CDP/shell workaround or user-tab manipulation was used.
