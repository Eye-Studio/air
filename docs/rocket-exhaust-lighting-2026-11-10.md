# Rocket Ground Light And Night Fill

## Cause And Implementation

Browser rocket plume was only a late emissive billboard pass. No scene-light
packet reached ground transport, and startup removed line-light capability
because Rocket had no authored lamps. Both browser and native rigid rocket
adapters also supplied constant RGB ambient, independent of night or Sun OFF.

`engine/effects/rocket-exhaust-lighting.mjs` produces at most one finite emitter
per authored nozzle, from the accepted flight state (five in this mission).
Uses current thrust, orientation and body-relative F64 position; clips the jet
segment against the planetary surface using a stable quadratic root. Existing
mean flame HDR radiance supplies the bounded approximate emitter radiance; this
is not a combustion/radiometric calibration. No particle-per-light growth.

`engine/game/rocket-rigid-layer.mjs` captures emitters and particles with the
same flight snapshot, rebases emitters before F32 conversion and expires data
with the accepted/discarded frame. `env/browser/app.js` admits line capability
for Rocket at initialization, packs sources before static lamps and passes the
same captured frame to rigid composition. Frame-generation skips discard it.
Existing line-light integral, shadow method, reflection and scene buffers are
reused. No new WGSL or render pass; lamp geometry stays disabled.

Rigid sky fill is now gated by Sun/atmosphere/density/intensity with a smooth
twilight factor. Deep night has zero authored ambient; direct Sun still uses
the altitude-aware eclipse test. Native adapter uses the matching formula.
This is a repaired approximate sky-fill policy, NOT integrated occluded sky
irradiance or physical atmospheric multiple scattering.

## Evidence And Remaining Limits

`tests/rocket-exhaust-lighting.test.mjs` checks surface clipping, ignition/cutoff,
power, tilt, rebasing, snapshot ownership, lifecycle, actual night/day rigid
frame and startup admission. Existing rocket suite also passes.

`tools/rocket-exhaust-light-gpu.mjs` executes the ACTUAL existing line-irradiance
function over a 128x128 pad witness with real emitter packets, reads every
pixel and compares against independent CPU integration. Local evidence:
`.air-agents/rocket-exhaust-light-20261110-checked/`. Five emitters, 904 pixels
above .001 red, maximum .1554352, maximum CPU error 1.63e-7, cutoff RGB zero,
15.50ms cold isolated pipeline compile, no validation errors. PNG inspected.
This witness explicitly disables occlusion; it is NOT game/shadow/FPS proof.
The first arbitrary coverage-threshold probe failed (904 rather than >1000);
the checked probe adds complete CPU numeric comparison, not fabricated pixels.

Ordinary browser image/FPS verification unavailable: Browser Use absent.
Native ground-light emitter packet/profile is NOT integrated by this change;
native receives only the night-fill correction. Rigid rocket does not yet
receive local flame irradiance. Smoke remains the pre-existing billboard
approximation. No claim these broader lighting tasks are complete.

## Delivered Checkpoint

Public runtime304455d593184331b73555fc14e81d490b439e44;
Deploy42711096366 SUCCESS and independent exact public HTTPS verification PASS.
Local HTTPS has web-equivalent5a8c17a1f6f31b24578b3b4e2a1273cb09e22bcc:
later commits only repair test fixtures and native ambient. Local trusted
verification PASS, clean web build163.8s. No existing server restart required.

Selected full Node suite3437PASS/41skip/0fail (3478tests), then retained GPU
archive test separately PASS. Root and selected actual Cargo --lib each run
both new native ambient tests successfully; --bin initially ran zero tests and
is NOT counted as test evidence. Shader assembly PASS, not GPU compilation.
The first full selected run exposed two stale host fixture assumptions; fixed
their mocked rocket dependency and both capture-boundary checks, then reran
the full suite. No historical shader hashes were repinned.

Retained115262B GPU archive: docs/evidence/rocket-exhaust-lighting-20261110/gpu.zip,
SHA2567c4721e0d6766c82b49b7fc151498b084552334e638eb8e8f37a44c8d0a598f0.
Delivery receipts beside it: public.json/local.json/deploy.json. The archive
test authenticates bytes and recomputes coverage/max/cutoff from raw F32 pixels.
