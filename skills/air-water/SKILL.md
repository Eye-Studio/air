---
name: air-water
description: "Implement Air volumetric particle liquids for movable glass vessels, large-water surface waves/storms, bathymetry, dielectric water/glass transport and Jolt coupling. Use for water-specific simulation and rendering, not generic rigid-body physics."
---

# Air Water

Read `docs/water-system-contract.md` before implementing water. It preserves
the two required modes, glass controls, optical media and acceptance gates.
Read `skills/feature-map.md` for current implementation/evidence; a contract is
not a completed solver. Keep candidate work explicitly separated from main.
The user permits a dedicated water subagent for independent conservation,
moving-boundary, wave/depth or optical-medium checks. Prefer Cursor for bounded
implementation and start with one additional specialist on disjoint work;
follow `skills/air-agent-workflow/SKILL.md` for cost and agent lifecycle.

`engine/water/vessel.mjs` is the CPU moving-boundary reference: finite annular
walls and solid bottom, open mouth, signed glass distance, oriented fluid-side
normal and wall velocity `linear + angular cross radius`. Pose intents use
meters/second and radians/second; world origins subtract in double precision.
`tests/water-vessel.test.mjs` covers walls/mouth, tilt, translated coordinates,
velocity and invalid/paused updates. This is not a PBF solver, rendered glass
or connected keyboard/mouse scene. Wire those separately before acceptance.

`engine/water/basin.js` generates a bounded local-meter island/lake mesh and
triangle-consistent height/depth samples (default512m patch,210m lake radius,
12m water depth). Reject out-of-bounds samples rather than extrapolating a
nonexistent floor. `engine/physics/water-terrain.js` builds an owned WASM Jolt
static mesh from that data; construction settings/results/POD temporaries are
released after body handoff. See `docs/water-basin-foundation.md` for evidence.
No game scene/planet masking or native MeshShape adapter is connected yet.

## Required Boundaries

- Small volumes: all-liquid particle simulation, moving hollow vessels,
  conservation, spill/pour and actual free surface. Do not substitute a tilted
  water plane or independent ballistic dots for the requested liquid solver.
- Large bodies: surface/depth-aware waves, shoreline, wind/storm, foam/spray;
  do not simulate the entire sea as a full-volume particle system.
- Simulation belongs to the gameplay engine. Jolt handles rigid bodies;
  shared GPU compute implements the fluid, through RHI adapters. Renderer
  consumes surface/medium data. Scenes and interactions belong to the game.
  Shared compute access must work without a rendered frame; a GPU physics
  shader is not automatically a render pass. Define resource ownership/barriers
  and synchronization rather than making physics depend on the camera loop.
- Common inputs specify meters, seconds, density, particle spacing, absorption
  units, anchors and transform velocities. Keep local GPU/solver coordinates
  precise on the planet. Do not duplicate scene/simulation logic by platform.

## Fragile Implementation Points

Neighbor searches must be spatially indexed, not all-pairs. Budget particles,
iterations/substeps, buffers and synchronization; measure solver separately
from reconstruction/transport. Do not infer cost from particle count alone.
Motion of vessel walls must enter contact velocities, not only positions.
Preserve displaced/spilled mass; numerical stabilization must not erase water.

One water material/transport contract serves both modes. Trace air/glass/water
interfaces with thickness, refraction, Fresnel/TIR and path-length attenuation.
Reconstruct particle surfaces rather than rendering the bulk fluid as opaque
spheres. Caustics must derive from refracted light with receiver/energy checks.

Bathymetry must affect planet ray intersections and Jolt/manual surface
corrections together. A flat/spherical hidden collider will block bottom walking
even when a render mesh appears submerged. Water itself is not a solid floor.

For related work read air-light-transport for rays/media, air-physics for Jolt
lifetime/contact ownership, air-render-architecture for compute ABI and
air-render-validation before claiming visual/performance acceptance.
