# Terrain-first Sun visibility (OFF full-RHI candidate)

Completed outcome: `terrain-first-sun-result-2026-11-12.md`; cost REJECTED.
The live-process statement below is historical protocol-creation context.

## Reused Acceleration

Existing local terrain has exact-triangle XZ DDA in
`shaders/webgpu/ray-intersections.js::intersectTerrainPatchLocalAt`, mirrored by
`engine/terrain/runtime-patch.js`, not a new terrain BVH. Resident packets use
the existing binding16 and bounded patch directory. Local meshes are NOT
automatically equivalent to global radial bilinear relief. No local miss may
certify the distant DEM clear; no plain sphere replaces enabled global relief.

`shaders/webgpu/terrain-first-sun-source.mjs` derives a Boolean helper from the
pinned canonical distance-hit function. Test local DDA once first; positive
local hit returns blocked. Otherwise execute the exact original global/sphere
branch and root masking, returning its positive-hit predicate. It does not
repeat local DDA on fallback. This reorders an OR of existing occluders, not
their surface math. Immutable scene buffers are required.

Only opticalDepthToSun and the bounded integrator's inline **Sun Boolean** use
the helper. Initial view clipping and nearest-root functions remain byte-exact.
Three full function pins, unique declarations and namespace guards reject drift.
An early version targeted opticalDepthToSun only; before any GPU run it was
extended to the actually delivered bounded Sun call. No inactive-helper run is
represented as a full consumer test.

## Frozen Protocol

Use selected c458166de checkout, same actual near-ground Rocket actor/camera,
authored UI lighting, delivered1e-4 atmospheric budget, unchanged512x320
internal/1024x640display, effects, caps and assets. Explicit flags from
`point-pair-atmosphere-only-2026-11-12.md` plus
`AIR_ROCKET_TERRAIN_FIRST_SUN=1` select exactly one atmosphereMain pipeline.
Despite reuse of the pair harness, pointPairParentElision is FALSE and
terrainFirstSun TRUE in settings/state reports; no angle/parent-elision candidate
is composed. Dedicated reader opt-in is mandatory; old qualification rejects it.

Keep all original12states, ABBAAB,8warm/32measured/cohort, phase-matched first
frames, exact raw HDR/display images and all median/P95/comparability thresholds.
At least10% Sun0/horizon whole-frame gain and all-state acceptance are required.
No threshold changes after results. This may NOT help the prior273local misses;
full consumer cost must decide, not source-level reasoning or compile success.

Read-only audit identified this reusable path. Source/runner isolation tests
pass; GPU run was launched with one owned process, no browser tab changes.
Output `.air-agents/terrain-first-sun-full-rhi-20261112`, session87222.
At protocol creation it is LIVE; runtime acceptance and deployment UNPROVEN.
Do not start another GPU job or retry merely because an observation times out.
