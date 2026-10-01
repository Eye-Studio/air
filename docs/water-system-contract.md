# Water System Contract

User requirements recorded 2026-10-02. Two simulation modes are required;
neither a complete fluid solver nor water rendering is currently accepted.
The isolated basin/Jolt foundation is only the first integration task.

## Modes And Scenes

1. `volume-particles`: simulate all liquid in small volumes, including a glass
   that can be lifted, lowered, tilted, emptied and poured. Particles carry
   mass/volume; spills remain liquid, not decorative particles that disappear.
2. `surface-waves`: large lakes/seas simulate the free surface and appropriate
   depth/current fields, not a particle for every part of the water volume.
   Spray, foam and breaking crests may use local secondary particles without
   pretending that the entire lake is a volumetric particle simulation.

Add a lake/island scene on the planet and a separate manipulable-glass test
scene. Preserve the existing lab/orbit/Earth scenes. The lake requires an actual
basin and dry island, with common render/collision geometry. The player must
descend below the waterline and walk on the bottom; water is not a solid floor.
Character drag/buoyancy policy must not silently prevent this requirement.

## Simulation Architecture

The gameplay engine owns fluid state, stepping, collision and rigid-body
coupling. RHI supplies compute execution and resource management; the renderer
consumes the reconstructed surface and optical medium. Game code authors
volumes, waves, materials, storm settings and interactions. Keep one common
algorithm/data contract with backend adapters, not a second native water demo.
GPU simulation is not owned by the 3D renderer just because it uses shaders.
Expose common compute execution through RHI independently of presentation:
physics schedules its solver; rendering schedules surface reconstruction and
optical passes from explicit simulation outputs. Account for shared-resource
ownership, barriers and frames in flight. Headless simulation needs no camera.

The pinned browser Jolt API exposes `ApplyBuoyancyImpulse`, not a GPU fluid
particle solver. Upstream buoyancy is not a simulation of a liquid volume.
Jolt remains responsible for rigid bodies; a separate fluid solver exchanges
boundary transforms/velocities and reaction impulses at simulation boundaries.
Avoid per-particle GPU-to-CPU readback every frame. Account for synchronization
latency when claiming two-way coupling.

Initial volumetric direction: GPU Position Based Fluids, with spatial neighbor
indexing, density iterations, viscosity/surface behavior, moving-container
boundaries and fixed/adaptive substeps. This is a real-time approximation, not
a claim of exact CFD. Particle spacing and iterations are numerical quality
controls, not independent changes to fluid volume. Validate density error,
mass conservation and thin-wall leakage before visual acceptance.

Large-water direction: a surface wave field with wind spectrum and local
depth-aware shoreline evolution. Storm controls should change wind/wave energy,
direction, breaking and spray coherently, not merely speed up a sine animation.
A heightfield alone cannot represent overturning waves: crest/breaking treatment
must explicitly cover that limitation. No global all-pairs particle solve.

Sources for algorithm decisions:
- [Position Based Fluids, Macklin/Mueller](https://mmacklin.com/pbf_sig_preprint.pdf)
- [NVIDIA GPU Gems water models](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models)
- [Jolt features and buoyancy](https://github.com/jrouwe/JoltPhysics)

## Glass Interaction

Provide a visible grab/manipulation mode, compatible with keyboard and mouse.
Suggested default mapping: arrows tilt, Shift+Up/Down lift/lower; primary drag
tilts, wheel changes height, alternate drag translates. Show bindings and
release/reset controls. Camera controls must not also fire while manipulating
the vessel; outside this mode existing camera behavior stays unchanged.

Expose platform-neutral translation/rotation intents. The moving vessel uses
current and previous transforms plus linear/angular velocity in the fluid
boundary solve, rather than teleporting collision geometry after each step.
Fast movement and tilt need collision-aware substeps. Keep an open mouth,
real bottom and finite wall thickness; collision walls and visible walls agree.

## Shared Optical Contract

Both modes use the same liquid material: IOR, wavelength/RGB absorption in
inverse meters, scattering and roughness. Use Snell refraction, Fresnel energy
splitting and total internal reflection with oriented entry/exit interfaces.
Apply Beer-Lambert attenuation along actual ray path length through water,
including paths to the bottom, not a fixed transparency alpha or camera height.

The glass is a separate dielectric medium with inner and outer boundaries.
Track air/glass/water transitions, including submerged glass, empty glass,
partial fill, spills and cameras below the waterline. An overlapping pair of
alpha surfaces is not an accepted medium stack. Refraction must reveal the
correct scene hit behind/under water; reflection uses the same scene transport.

Caustics are refracted illumination deposited/estimated on real receivers,
with energy accounting, occlusion and motion driven by surface shape. A moving
procedural bright pattern is not proof of caustics. In deep water the attenuated
light reaching the bottom must decrease consistently with the medium model.
Keep water motion vectors, AA/footprints, optical history and HDR ordering
consistent with the existing temporal/camera contracts.

## Planet Basin And Acceptance

Use f64 global anchors and local-meter terrain/water data. Carve or replace
the planet surface within the basin footprint for primary/secondary/shadow
rays AND collision/support/profile corrections. A terrain mesh drawn above an
unchanged solid sphere cannot provide an underwater walkable depression.
Share the tessellated surface or an explicit error-bounded representation;
test shoreline transitions and translated planet coordinates.

- Glass: level, slow/fast lift, quarter/full tilt, spill, pour, rotated container,
  conservation, density error, thin-wall leakage and moving-boundary velocity.
- Lake: dry island/shore, wading, underwater bottom walk, wet/dry transition,
  storm calm/high settings, near/far waves, crests/spray and camera entry/exit.
- Optics: empty/filled glass, above/below water, grazing Fresnel/TIR, shallow/deep
  attenuation, reflected and refracted objects, caustic receiver energy.
- Hosts: common scenes/settings/solver behavior, actual WebGPU and native GPU
  pipelines, console errors and matched CPU/GPU timings after warm-up. Assembly
  or a CPU reference alone does not prove working water on a platform.
