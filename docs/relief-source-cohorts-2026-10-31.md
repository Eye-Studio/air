# Relief Source Cohorts

## Scope

Research implementation in `.air-agents/release-validation/menu-route-96812632`.
This is the host integration successor to `overview-relief-source-2026-10-31.md`,
not a new GPU equivalence or FPS result. Public runtime is unchanged.

## Methods And Invariants

- `shaders/webgpu/overview-relief-source.mjs` is now the shared pure source
  specialization. Browser module registration, native assembly, assembly checks
  and test helpers register the same implementation. Old tools paths re-export.
- `shaders/webgpu/ray-pass-manifest.js` selects the canonical entry closure,
  specializes only a reachable overview relief graph, then selects again.
  Default/full output remains unchanged; overview output matches the previously
  GPU-checked transform byte for byte. Shader layouts are unchanged.
- `engine/terrain/relief-source-capability.mjs` validates the owned v1 overview
  schema. It is not a slope certificate or permission to suppress detail.
- `rhi/webgpu-pro-pipelines.js` banks by relief capability AND cloud capability.
  Preparing full terrain leaves overview active. Explicit commit alone publishes;
  demanded reflection/DOF/cloud passes must all be ready. Growing demand requires
  catch-up. Full never implicitly downgrades, including later cloud publication.
  Failed compilation is explicit and is not automatically retried.
- `rhi/webgpu.js` owns packet bytes before async compilation. A pending upgrade
  holds no exclusive terrain buffer transaction. Candidate buffers and all eye
  bind groups allocate at idle commit. Packet, source bank and view bindings
  publish together, with rollback. Publication requires a real frame and resets
  temporal/motion/exposure histories; the browser forces this upstream too.
- Actor and camera residency accept synchronous or asynchronous GPU preparation.
  Old terrain stays resident until a later frame publishes. Actor/Jolt preparation
  uses the latest publish call's poses, coverage and origin, not earlier captures.
  Stale results retire without publication; cleanup can be drained with whenIdle.
- `engine/terrain/initial-relief-publication.mjs` separates initial loader/compiler
  completion from publication. Only render-boundary publish prepares/commits.
  Scene teardown retires prepared or late transactions without changing the scene.
  Post-commit notification failure does not roll back an already published GPU.
- Browser `reliefSourceCohorts=1` is restricted to ordinary loopback framePerf
  sessions with global relief. Default source capability remains full. Orbit fine
  and point demand remain enabled and can request a full cohort. Scene names and
  altitude do not decide packet compatibility.

## Verification And Limits

Initial scoped integration: 47 tests passed, one Naga test skipped without an
explicit validator path. Updated existing host/teardown/source-contract tests:
64 passed, three skipped. Assembly check passes. Full suite with an explicit
actual Naga executable: 2937 passed, zero failed, one skipped (58.426s).
After that full run, added a gate that chooses full immediately when the initial
loaded packet already contains fine/point detail; 27 affected host/publication/
teardown tests pass including the new gate. No scene-name approximation.
The complete research web build passed (130.3s): app.92f6c0684f.js,
character.61da2f8a2a.js, styles.be87a848e6.css. Its build-info inherits the dirty
research Git parent and is NOT a clean source provenance receipt. Native offline
cargo check passed (29.75s, 52 warnings), using the shared source assembly/Naga
path. Logs: research test-relief-cohorts-final.log, test-relief-hosts.log,
build-relief-cohorts.log, native-relief-cohorts.log. None is runtime acceptance.

No new ordinary GPU image, current-cohort pipeline compilation, frame timing,
native runtime capability selection or production deployment is established.
Native consumes the shared source generator but still selects full at runtime.
The earlier 11.197s vs 96.011s production Solar pair belongs to the prior frozen
source fixture, not this new host. No FPS improvement is claimed from unit tests.
An explicit failed-upgrade retry UX and full scene/stereo transition acceptance
remain open. Do not enable the optimization publicly from build success alone.
