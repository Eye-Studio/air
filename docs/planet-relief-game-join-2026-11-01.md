# Join Game Source Publication To Mesh Preparation

## Implemented Path

`env/browser/app.js` now routes initial, actor/Jolt and camera relief publication
through `preparePlanetReliefGpu`. Ordinary/default rendering still uses the
existing source transaction. The existing loopback `planetMesh=1` mode instead
uses the joined source/mesh path; it is not enabled in public/default settings.

Three publishers now pass stable CPU metadata before GPU preparation:
`initial-relief-publication.mjs` and `relief-residency.mjs` pass the exact payload
as `options.source`. `relief-camera-residency.mjs` caches its candidate surface
before preparation and returns that same object from `viewSurface()` after
commit. Initial/primary camera surfaces retain exact payload identity. Failed
publication retains the prior surface. Actor physics preparation still uses
the later publication call's live poses; commit/rollback ordering is unchanged.

`engine/terrain/planet-relief-cohorts.mjs` coordinates source publication with
the existing mesh residency and ONE shared worker. A source lease suspends new
LOD requests, cancels/drains old work without invalidating the served complete
cover, captures/cooks the pending source, and prepares GPU resources only from
an idle `isReady()` publication poll. Asynchronous completion neither allocates
GPU resources nor publishes. Competing publishers wait for the same lease and
real resource retirement rather than creating another worker.

The coupled commit publishes GPU resources plus source/LOD residency adoption;
rollback restores both. Adoption records the exact source object and worker
snapshot, so the game's next same-source request does not invalidate the newly
committed mesh. Cancellation drains a noncooperative cook and disposes late GPU
results. Failed GPU retirement keeps the lease and supports transaction-disposal
retry. Host teardown aborts/drains this path before RHI destruction.

Worker snapshots contain transferred buffers. A new-source cook evicts the old
worker field, so rollback cannot reuse an old detached snapshot. Acquiring a
source lease drains old work and clears that cache. Successful adoption installs
the new resident snapshot; rollback/failed preparation recapture the old field
for its next LOD request. A real worker-port regression covers this case.

## Actual Browser Gate

`tests/planet-relief-joined-gpu.html` executes actual initial/camera publishers,
the browser scene port, a real module Worker, canonical source snapshots/cooks,
and actual compound GPU scene-buffer transactions. It uses controlled constant
global fields at production packet dimensions (2160x1080), coarse mesh cells2,
and three view slots. Its RHI adapter invokes the actual low buffer owner, not
the complete RHI/renderer pipeline factory.

Result: PASS, errors `[]`, ONE worker, FOUR cooks, one worker termination, four
GPU readbacks destroyed and device destroyed. Initial and camera source identity
remain exact and cause no immediate invalidation. Source height100 is replaced
by200; a prepared300 source is committed then rolled back to200; LOD after that
rollback succeeds on200 with the same worker. All three GPU view headers and
source headers match. No transport shader was compiled or dispatched, and this
is NOT an ordinary scene image, Jolt/GPU combined gameplay, or FPS measurement.

Stage command (existing HTTPS server only):

```text
node tools/stage-planet-mesh-retention.mjs <new-server-dist/tests/path> --joined
node --test tests/planet-relief-cohorts.test.mjs tests/planet-mesh-scene-port.test.mjs
```

Exact staged bundle/worker/scripts, source hashes, raw report and screenshot are
under `docs/evidence/planet-relief-game-join-2026-11-01/`. The production bundle
build is a separate artifact, not the executed QA bundle.

## Verification And Limits

Codex Gauss audited actor/initial routing read-only; Codex Noether implemented
metadata and publisher tests. Both closed. Coordinator implemented/reviewed the
source lease, shared controller, browser/app routing and integration gates.
Cursor model-executor breaker remains active; no paid retry was started.

First broad suite had two failures in the extracted ordinary host fixture: it
did not include the new actual routing helper. The repaired fixture executes
that helper and checks both default and joined routes. Failed log retained.
Final full suite:3357 tests,3325 PASS,32 skipped,zero failures,95.47s. Focused
publisher/controller/host checks46 PASS; worker/cohort focused14 PASS. Production
build120.3s PASS/assembly PASS; terminal output retained. Build provenance is
d6013f81 plus local changes (not a clean public artifact). No native application run.

The source-only exclusive shader is STILL NOT selected by RHI. Its previous
full Solar5613.7ms result still fails the unchanged5000ms continuation gate.
Do not rerun the old canonical fallback525s or completed component gates.

Next: exclusive host/startup admission with complete per-view source readiness
before dispatch, optional pipeline demand and coherent frame/history handling.
Do not compile a mandatory slow canonical escape bank. This hook does not yet
remove every direct invalidation path; explicit invalidation and direct relief
uploads remain unsafe for exclusive dispatch. Source approximation/LOD normals,
moving HDR, whole-GPU/FPS, native ownership/parity and public release are OPEN.
The initial coarse cover and main-thread snapshot/packet validation costs are
not accepted image-quality/frame-budget solutions. Full original goal remains
active, not narrowed to this source-loading gate.
