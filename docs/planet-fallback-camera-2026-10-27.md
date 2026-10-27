# Planet Detail After Initial ETOPO Fallback

## Implementation

`env/browser/app.js` forwards the explicit planetary point policy to
`createPlanetCameraRelief()` in `env/browser/global-relief.mjs`. Camera point
IO and `engine/terrain/relief-camera-residency.mjs` demand no longer depend on
whether startup happened to obtain an actor point field.

`engine/terrain/relief-interests.mjs` composes the actor/camera coarse parents
first. For an ETOPO-only actor, a camera GLO30 window uses existing v3 point
transport only when its ENTIRE angular support is disjoint from the actor's
complete 10-degree fine rectangle. Longitude overlap uses circular distance;
touching edges and a 1e-9-degree margin remain protected. Missing actor fine
coverage fails closed. No invented actor point samples, terrain plane, shader
ABI, new pass or extra resident point capacity is introduced.

The camera transaction still owns the installed point frame and restores the
exact actor packet when interest returns. Actor payload, scene transforms,
collision mesh and Jolt are not replaced by this camera-only publication.

Explicit terrain retry now reaches `createPointReliefLoader.retry()` through
both residency adapters. This clears the service-404 circuit breaker/error,
retains verified immutable samples and performs no request until new demand.
Disposed owners cannot revive loaders. No automatic paid/network retry added.

## Evidence

Focused 26 Node tests pass; a later explicit-policy-OFF control also passes
(eight camera residency tests). Full suite before that test-only addition,
with actual Naga validator:
2098 total / 2097 pass / 1 skip / 0 fail, 45.815 seconds. New tests execute
ETOPO startup -> remote point load -> GPU transaction -> exact actor restore,
retry recovery/cache retention/disposal, and protected boundaries/date seam.
Separate existing real Jolt tests pass: 360 contact steps, max gap
0.008835198856214421m at 1e12m translation. That is NOT a new live migration
test: this change leaves the actor's physics generation unchanged.

Actual trusted HTTPS, existing Chrome tab1570324445, no extra server:
`/tests/point-relief-gpu.html?site=alps&camera=fallback` PASS. The page loads
real Alps/Moscow point fixtures with SHA checks and real ETOPO parents,
leaves Moscow actor ETOPO-only, composes Alps camera GLO30, checks actor
rectangle equality, executes production intersection WGSL and actual RHI
storage/frame upload, then reads GPU roots/normals back. Observed result:
225 rays, packet v3, 0 misses, 0 invalid normals, maximum distance error
0.3728493572016305m, normal error0.009733042350134233, GPU errors[].
Full AX result saved directly from the browser API:
`docs/evidence/planet-fallback-camera-2026-10-27/alps-camera.txt`.
Two further actual runs PASS/errors[]: `moscow-actor.txt` checks225rays on
unchanged ETOPO actor support (distance error0.07364857976972417m, normal
error0.015716443267024146); `moscow-camera.txt` reverses actor/camera sites,
225rays (distance error0.0732820085631829m, normal0.0004727765546676398).
Total675actualGPU rays. Returned the existing tab to the newly built menu;
no live scene/compiler or extra native/browser/server process was left running.
This is not a full-scene image or FPS capture. QA sources staged using existing
`node tools/stage-point-field-qa.mjs`; normal build removes that overlay.

Codex Wegener read-only physics audit confirmed that existing
`prepareTerrainPatch` is terrain-only, not an atomic actor/static-pose migration.
Cursor independent review7e7ecae6 failed terminal after7.75s, ECONNRESET,
exit1/no changes/no report findings. No paid retry; not a completed review.

Web build PASS125.5s, built2026-10-27T18:45:34.632Z, base d5431538 DIRTY:
app.9d3e6b8e03.js / character.a2dfa7b445.js / styles.be87a848e6.css.
Existing trusted `https://localhost:4173/build-info.json` returns those exact
identities. Unrelated Swiss candidate remains dirty; this is not a clean
release or a deployment. QA overlay was restaged after building.

## Remaining Work

The first-actor bootstrap guard described below is superseded by the explicit
world/pose transaction in `docs/planet-live-relief-migration-2026-10-27.md`.
Its real solver gates pass; ordinary scene/public/native acceptance is still
open. Preserve this camera-only evidence as a historical independent gate.

This is a step toward arbitrary planetary detail, not its completion. Nearby
overlapping camera point windows are intentionally withheld after fallback.
Late first actor point activation remains guarded: it needs a rollback-capable
transaction covering sphere poses/velocities, static transforms, terrain, GPU
and host state, or a precisely shared protection mask. Removing guards alone
can bury the house/astronaut. First fallback mesh spacing16m versus point4m
must also be handled. Fine polar coverage remains source-limited.

Ordinary scene startup/image/FPS, native consumption, public availability and
deployment of this checkpoint remain unverified. Existing cloud compiler cost
and every original goal acceptance gate remain open.
