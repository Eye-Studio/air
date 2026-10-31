# Demand-driven Primary Transmission Preparation

## Material Delta And Status
This is preparation scheduling, NOT the rejected universal primary-Glass
classifier/indirect rendering admission. That earlier view pair gained4.3..4.9%
on fixed Earth but regressed active-ring Orbit2.5..2.9%; do not repeat it.
The current proposal lets ordinary Specular prepare without automatically
compiling expensive primary Glass, while preserving world/secondary geometry.
No host/compiler scheduling integration, GPU demand observer, actual GPU test,
startup saving or deployment is implemented/claimed yet.

## Implemented Components
- Shared manifest explicitly defines `transmissionFallback`; default orders
  unchanged. `ray-resolve-entry.js` writes every active-view fxScratch pixel
  from CURRENT litColor RGB and canonical packAtmosphereDistance(hit0.w).
  litColor alpha1 is NOT valid packed distance. It preserves active-view bounds,
  eye offsets and existing Glass bindings. Preview/resolve bytes unchanged.
- Selected leaf6657B, SHA256
  `260d556e9a56fbf35c85a38d745f01a6134e518dae41f345396ed90dff9ffb98`.
  RHI resource metadata maps it to Glass.8builder/layout/Naga tests PASS.
- `rhi/transmission-preparation.mjs` reuses the progressive-core publication
  owner rather than duplicating its compiler/abort/error state machine.
  Negative observations never mark ready, change rendering or authorize a
  skipped initialization. Positive/unknown requests latch one job; failures
  including falsey values stay explicit. Explicit retry drains the predecessor;
  only real-frame publication can expose readiness.7lifecycle tests PASS.
- Existing preview/source/host regressions were rerun alongside these:28PASS
  in the final focused combined invocation. Not a full-suite/build/GPU result.

## Safety / Required Integration
Fallback is intentionally TEMPORARILY OPAQUE for actual Ring/Water primary
pixels. It is not optical equivalence, final quality or an acceptable permanent
water mode. UI must say transmission pending/error until original Glass is
published. Ordinary pixels/misses retain initialized scratch color/distance;
SpecularOFF atmosphereGlass also requires full-view fallback stores.

Split compileReflectionPasses/hasReflectionPasses and RHI demand/promise/error
ownership; otherwise Glass is still warmed unconditionally and no startup
work is removed. Original Glass publishes atomically at a real frame boundary
across all eyes, invalidating temporal/framegen/exposure history.

Demand observation must use actual primary GBuffer BEFORE later character/
rigid rewrites, aggregate every eye/view and retain unknown/map errors as a
request for real Glass. The existing full-target mono manual readback is NOT
that owner. Use bounded classifier-only asynchronous readback, no finalizer or
indirect rendering; no per-frame GPU wait, backlog or borrowed-texture destroy.
Stop observation after original Glass readiness. A stale negative can affect
only preparation timing, never scratch initialization or a final-ready claim.

Next gate is actual observer/resource ownership + canonical host integration,
then numeric/poison and visible-first-Ring transition, dense Orbit and ordinary
Earth compile-set/image/cost tests. Do not call passing component tests a fix
or ship default-OFF tooling merely to count a deployment. Full goal unchanged.
