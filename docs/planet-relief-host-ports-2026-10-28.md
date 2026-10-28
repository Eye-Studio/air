# Shared Planetary Relief Host Ports

## Implementation

Checkpoint b4e420f3 moves the existing verified acquisition/residency code out
of env/browser, without introducing another height formula or source recipe:

- engine/terrain/fine-relief-loader.mjs owns ETOPO60 manifest/tile integrity,
  bounded eight-tile residency, cancellation and single-operation admission.
- engine/terrain/point-relief-loader.mjs owns GLO30 service polling, metadata/
  geometry/hash validation, two-region residency, explicit retry and disposal.
- engine/terrain/planet-relief-stream.mjs owns global overview verification,
  fine/point composition, independent actor/camera residency and field packets.
  Local terrain-stream construction is an explicit createTerrainStream port;
  the shared implementation no longer selects EngineBrowserTerrainStream.
- env/browser/{global,fine,point}-relief.mjs retain compatible exports. Only the
  global wrapper chooses the browser terrain-stream adapter and publishes its
  window.EngineGlobalRelief facade. Probe/release tools now import engine code
  directly rather than importing the browser facade for its side effects.

All source identities, integrity hashes, schemas, packet formats, composition
equations, height datums, retry policies, budgets and publication transactions
are preserved. There is no shader/renderer/physics algorithm change. Host ports
still supply fetch/WebCrypto/cancellation and terrain stream construction.
Importing the shared graph performs no IO or browser-global access.

The QA source overlay explicitly stages the new three modules and the existing
view-query dependency. Its transitive closure is regression-tested, so moving
sources does not silently break the unbundled precision pages.

## Executed Checks

Focused packet/fine publication/point loader/actual point physics/Docker closure
tests completed with exit0 (22 dot results). These include existing real-source
and Jolt migration cases, not only mocked imports. Full Node dot suite
subsequently completed with exit0. Normal npm build completed90.9s at dirty
b4e420f3, appc6794efc1e/module56ab3e202e. Permanent data packs were reused, not
downloaded again. HTTPS build-info confirms those local bundle identities.

Independent Codex air_validator Faraday added ONLY
tests/planet-relief-host-ports.test.mjs: six tests pass for fresh Node imports
with throwing browser globals/IO, exact compatibility identities, missing-port
rejection, custom factory publication/disposal/failure and dependency/staging
closure. Coordinator reviewed the tests; worker closed without touching parked
shader/native work. Cursor's existing paid-model breaker was not retried.

## Limits And Next Integration

This is a shared-source boundary, NOT completed native planetary rendering.
Native build tooling can import these ES modules; the Rust runtime does not
magically execute JavaScript. A real executable/shared-data bridge, native
actor/view owner, production binding18/capability, photograph atlas and atomic
physics/GPU publication still need integration. Do not replace that work with
another exported fixed-region snapshot or claim Rust parity from Node tests.
See native-planet-data-gap-2026-10-28.md and engine-layer-contract.md.

The previous release8d41296d public ordinary full-ready image remains separate
evidence. New normal local browser at dirtyb4e420f3 executes actor Moscow/Jolt/
waits0 and independent Himalayas camera GLO30 active. FOV120/focal7mm/datum12km,
photos idle with four WorldCover layers/LOD10/38.18m and atmosphere ready.
Actual image inspected, AX/JPEG/empty error log saved in
docs/evidence/planet-relief-host-ports-2026-10-28/. Same tab1570324445 was reused;
no viewport override or new server. Reflections are still compiling; do not
reload that compiler. This closes the local data-path regression gate, not
full-ready/performance/new-public/native acceptance. No FPS claim at1Hz RAF.

Accepted source/tests98eb5578dbaa497a8b0a5c30118003aa03056436 promoted to main
after fresh remote ancestor/path review, excluding all parked shader/native
changes. Normal Deploy40686494013 started; delivery requires its own terminal
CI and exact public HTTPS gate. Do not infer delivery from this push.

## Delivered And Settled

The above pending gates subsequently executed: Deploy40686494013 completed
SUCCESS (build122810062817/deploy122811685876; world-data-check122810064762
skipped as expected). Exact public HTTPS revision98eb5578, declared bundles/UI
PASS; actual verifier output public-web.json is in the evidence folder.
Public app1664a9b23a/module56ab3e202e, builtAt2026-10-28T12:19:31.601Z.
Completed build logs show ALL FOUR geographic preparation RUN stages CACHED.
No restart/retry or extra Telegram check was performed.

The SAME local candidate page also REALLY reached atmosphere/reflections ready
and photos idle without reload. Saved full-ready AX/JPEG/empty error log were
inspected. This supersedes the local live-compiler warning above, not the open
FPS/whole-planet-quality/native gates. New public GPU execution is still distinct
from the exact delivery check; don't substitute the older8dpublic image.
