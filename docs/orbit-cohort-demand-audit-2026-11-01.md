# Orbit Cohort Demand Audit

## Current Finding

Read-only coordinator/independent Codex review following the terrain-header
release. The existing overview-v1 specialization substantially reduces one
Solar pipeline's creation cost, but ordinary Orbit promptly requests fine ERP
terrain and therefore needs the full source bank. Do not promote overview as a
universal default from its old component numbers or repeat that compile trial.

Actual source paths:
- `env/browser/app.js::prepareGameplayScene` installs actor ground DEM/Jolt
  patches only for Earth, not Orbit. The hypothesis that Orbit unconditionally
  creates an actor ground collider is false.
- `ensurePlanetReliefStreams` creates the camera stream for Orbit with
  protectPrimary:false. Actor regional streaming additionally requires Earth
  and a live terrainStream.
- Per-frame camera requests use `EngineWorld.surfaceViewInterest`.
  `engine/world.js` retains a lat/lon fallback when its forward ray misses Earth.
- `engine/terrain/relief-camera-residency.mjs::request` computes fineReliefPlan
  even for a distant camera; distance/metresPerPixel gate point acquisition,
  not this 60-arcsecond ERP window. This explains the observed overview->full
  transition without an actor ground-collider request.

## Decision

Do not solve this by altitude, scene name, disabling fine data, or forcing a v1
shader to reject new packets. The existing near-view footprint is an IO hint,
not a proof that no detailed surface is visible: limb/corner rays, reflection
and transmission through the orbital tube matter. Existing camera/actor/Jolt
publication must remain atomic.

The old aerial field is already deployed under its cost gate; its historical
default-off receipt is not current-state evidence. It cannot simply be counted
as a new available optimization. Single-point specialization may also lose the
current full-source aerial path, so old isolated gains cannot be added.

The remaining product gate is a measured ordinary overview/fine transition with
complete required passes and healthy detail publication. A source capability
for the real fine-only packet, or a geometrically qualified projected-detail
demand policy, would be a material new implementation; neither is implemented
or accepted by this read-only audit. Do not dispatch another generic shader
split or paid compile retry under a new name. No new GPU trial/FPS claim here.
