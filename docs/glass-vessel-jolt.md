# Dynamic hollow glass Jolt WASM body

Checkpoint 2026-10-05. Authors a real dynamic hollow-cylinder glass vessel in an
existing Jolt WASM world. Not ordinary scene wiring, pour/puddle coupling,
pressure/CCD reaction, native parity, or FPS acceptance.

## API

`engine/physics/glass-vessel-body.mjs::createGlassVesselBody({
Jolt, bodyInterface, vessel, objectLayer, isStepping,
segments=64, densityKgM3=2500, bodyGeneration=1})`.

`vessel` comes from `createGlassVessel` (bottom-origin local `y=0…height`).
Caller owns the world. Synchronous `isStepping()` must return exactly `false`
before create, snapshot, or dispose. Returns a frozen handle
`{body, getSnapshot(), dispose(), bodyGeneration, geometry}`.

## Faceted geometry

`StaticCompoundShapeSettings` children, density set on each before `Create`:

| Child | Shape | Local extent |
| --- | --- | --- |
| Bottom | `CylinderShapeSettings(halfHeight=bottomThickness/2, radius=outer)` at origin `(0, bottomThickness/2, 0)` | closed disk `y∈[0,bottomThickness]` |
| Walls | `segments` × `ConvexHullShapeSettings` (8 vertices/sector) | annulus `r∈[inner,outer]`, `y∈[bottomThickness,height]` |

Open top and empty cavity: no lid, no inner fill. Segments integer `16…128`.
Convex radius is a fraction of wall thickness so thin walls stay solid.
This is a faceted approximation, not identical to the analytic fluid SDF.
`geometry.maxRadialDeviationM = outerRadius*(1-cos(pi/segments))` reports the
chord deviation; default64segments/43mm outer radius gives about51.8micrometers.
Fluid-vs-rigid boundary agreement remains a coupling acceptance requirement.
Faceted wall sector volume uses chord trapezoids
`½(ro²−ri²)sin(Δθ)·(height−bottom)`; bottom uses exact cylinder volume.
Mass = `facetedVolumeM3 · densityKgM3` (glass, not water). Body motion uses
Jolt mass/inertia from the density-bearing children.

## Pose And Snapshot

Body `GetPosition` is the vessel bottom origin; COM is offset along the solid.
`getSnapshot()` returns plain finite CPU fields: bottom `position`,
`orientation`, `centerOfMass`, bottom-point `linearVelocity`
(`v_com + ω × (bottom−COM)`), `angularVelocity`, and `bodyGeneration`.
Local pose components must be finite with `|x,y,z|≤4096` m; orientation is a
normalized right-handed unit quaternion.
Dimensions must remain distinct positive f32 values; density, mass and inverse
mass must also survive f32 conversion. Object layer is u16. The dynamic vessel
uses LinearCast rigid motion quality; this is not the fluid CCD reaction.

## Lifecycle

On create/error paths, temporary `Vec3`/`Quat`/`RVec3`, pending child settings,
`ShapeResult`, `BodyCreationSettings`, and compound settings are destroyed;
refcount ownership follows jolt-physics@1.1.0 (`AddShape` AddRefs children;
destroy compound after body handoff). Never destroy the world.
`dispose()` is idempotent, requires between-step, and runs `RemoveBody` then
`DestroyBody`.
Native-zero wrappers from CreateBody are rejected before any body access.
An owned cloned BodyID survives a failed detached-body teardown; dispose closes
snapshot access immediately and tracks removal/destruction independently.
Retrying a failed DestroyBody does not repeat RemoveBody. Complete cleanup
before destroying the caller world; unexpected native mutation faults require
the caller to stop simulation, not continue with uncertain state.

## Grab Controls And GPU Application

`engine/physics/glass-vessel-controls.mjs::applyGlassVesselControl(adapter,intent)`
accepts the existing mapped active grab velocities. Between-step application
sets `v_COM=v_bottom-omega cross(bottom-COM)` and angular velocity; explicit
inactive intent leaves physical velocities unchanged. Speed bounds match the
authored controls (1.5m/s, pi/2rad/s). Allocate both vectors before mutation;
partial setter/activation faults poison the handle, preventing active/inactive
retries. Temporary vectors are freed even when the second allocation fails.
This is a velocity grab, not a force/constraint-based hand simulation.

Actual `tests/liquid-boundary-fluid-gpu.html?jolt=1&hollow=1` passed44GPU cases,
including10 decoded capillary feedback applications to this dynamic compound
(not a sphere). Rotated/nonzero frame, actual COM and inverse-inertia oracle;
default body mass0.2845781106kg. Control witness bottom velocity(0,0.2,0)m/s,
angular(1,0,0)rad/s within1e-7 and inactive release preserves the state.
Evidence `.air-agents/hollow-glass-jolt-gpu-20261005.json`, errors[]/console[].
The compound oracle uses actual Jolt mass/inertia separately from mutating
impulse APIs; it does not certify analytic cylinder inertia. Sphere mode keeps
the independent analytic sphere oracle.

## Evidence

```text
node --test tests/glass-vessel-jolt.test.mjs
```

2026-10-05: 2/2 pass, `duration_ms` ≈149 (wall ≈1.95s including WASM load).
Covers invalid preflight; real WASM dynamic floor rest; mouth-center fall-through
with bottom catch and inner/outer side blocks (cup pinned kinematic for probes
only); dynamic finite mass vs faceted glass density; COM vs bottom origin;
bottom velocity point conversion with non-identity pose; dispose stepping gate
and idempotence.

## Open limits

Coordinator owns ordinary scene/default activation. Not yet: pour/puddle/volume
windows, fluid↔rigid interleaving, pressure/CCD reactions, native body parity,
or measured FPS.
Cursor e08eb71d completed283.54s/three allowedfiles/no violations. Coordinator
integrated and strengthened native-null, f32/layer/motion-quality, controls and
failure-cleanup paths. Independent Erdos source review findings were fixed with
real-WASM allocation/cleanup fault tests and control retry regressions.
Final narrow Erdos recheck found no remaining source findings. Full1559JS tests
passed40.974s; browser build and Pro assembly passed. No native execution,
ordinary rendered glass scene, pouring or FPS acceptance is implied.
