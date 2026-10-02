# Particle Liquid Foundation

Status 2026-10-02: CPU references, not an available glass scene or complete
fluid simulation. No GPU liquid, reconstructed free surface or spill rendering
is delivered by these modules.

## Initial Population

`engine/water/particle-seed.mjs` generates a deterministic nonoverlapping rest
lattice inside the finite glass cavity. Fill depth is above the inner bottom;
particle centers leave their radius clear of walls, bottom and initial fill
surface. Empty fills remain empty. Candidate and output population budgets
reject rather than silently truncate liquid. No random placement or decorative
particle lifetime is introduced.

Each equal-mass particle represents `spacing^3` cubic meters at rest density.
Reported requested geometric fill volume and represented discrete volume are
separate: the lattice does not claim exact continuous-cylinder volume. Particle
radius controls collision clearance and must not exceed half the spacing; it
is not used to redefine mass as an opaque sphere volume.

`fromVesselLocal` rotates local offsets and adds `pose.position - origin` in
double precision. Never add small offsets to a 1e12 world position and subtract
the origin afterwards. The rotated large-origin seed matches the origin-zero
seed exactly in the test. Initial velocities are zero in the solver frame;
this is not a promise of equilibrium in an accelerating or rotating vessel.
Seeding rejects when the estimated local-coordinate ULP exceeds one millionth
of the smaller spacing/radius: large local bottom offsets or an unreduced
world anchor must not collapse distinct particle layers into coincident mass.

## Density Projection

`engine/water/pbf-reference.mjs` implements equal-mass, compression-only PBF
Jacobi density projection in local meters. Poly6 density includes self;
Spiky gradients drive density corrections. Epsilon has units inverse square
meters. Spatial cells of size h inspect 27 neighbors with support checks and
are rebuilt per iteration. The independent all-pairs test oracle does not use
the production kernel helpers.

The routine copies inputs and preserves particle count/mass. Particle count,
iterations and neighbor examinations have explicit budgets. Exhaustion returns
the last fully applied position iteration, `converged=false`, and null density,
constraint and multiplier diagnostics with `diagnosticsComplete=false`; partial
neighbor sums must never masquerade as measured density or convergence.
Reported visits never exceed the budget. A zero-iteration call still needs
enough budget for complete density diagnostics.

Safe-integer spatial cells require local rebasing. Nonrepresentable scales,
overflowing density/gradients and singular compressed constraints fail rather
than fabricate a valid solve. Coincident particles are reported; no arbitrary
separation direction is injected. Final densities refer to returned positions;
multipliers come from the last pre-correction constraint evaluation, which may
stop without correction if that population is already within tolerance.

Not implemented in the density module: prediction/gravity or velocities.
The combined prototype below adds those for translating vessels. Viscosity,
artificial pressure/cohesion, full rotational boundary response, adaptive substeps, GPU execution,
surface reconstruction or actual glass interaction.

## Moving Glass Collision

### Motion Reference

`vessel-motion.mjs` owns the shared normalized quaternion interpolation used by
CCD and supplies an immutable, local-meter pose-motion snapshot. Linear velocity
comes from pose displacement over dt; world-axis angular velocity comes from the
shortest relative quaternion, with a difference product preserving tiny turns.
`boundaryVelocity(point,fraction)` evaluates linear plus omega cross the actual
relative point at that interpolated pose. Its point and returned poses are
already LOCAL to the supplied origin; do not subtract that origin again.

The snapshot copies anchors and endpoints. Returned velocity fields are frozen
so callers cannot change the curve while leaving the reported derivative stale.
Antipodal quaternion endpoints do not invent a full turn. More than90degrees
or declared angular-velocity full-spin aliases require explicit motion substeps.
This pose helper is not rotational contact response or a completed tilt solver.

Independent Raman review found no actionable issue. A120case bounded probe
covered arbitrary initial orientations/tiny turns/antipodal endpoints (maximum
angular error7.66e-16). Unit tests also compare boundary velocity against a rigid
finite-difference trajectory with an arbitrary initial orientation and cover
large-origin covariance, antipodal endpoints and rejected full spins.
Final full suite651PASS/zero skips60.941s in
`.air-agents/full-suite-vessel-motion-20261002-v3.log`. This verifies source
regressions, not a deployed rotational fluid or render/GPU feature.

### Collision Query

`engine/water/vessel-collision.mjs` conservatively sweeps a finite-radius
particle against moving finite annular walls and a solid bottom; the mouth
remains open. Particle endpoints are local to the supplied f64 origin. Vessel
poses stay global and subtract that origin before collision arithmetic.

The Lipschitz motion bound includes relative translation and shortest-arc
rotation. Chord-derived angles preserve tiny rotations when quaternion dot
rounds to one. Rotation over 90 degrees per substep is rejected, including
angular-velocity full-spin aliases. Iteration exhaustion is `unresolved`, not
`clear`; initial penetration is `overlap`, not a invented impact response.

Analytic nearest wall/bottom features yield a real surface contact point and
boundary velocity `linear + angular cross radius`. Tied features use a
deterministic single feature, not a blended normal projected into empty air.
This query does not implement collision response or depenetration.

## Evidence And Next Gate

Focused density/vessel/CCD suite: 27 tests passed, zero skipped, 82.0907ms in
`.air-agents/water-particle-foundation-20261002-v3.log`. Covers independent
Jacobi comparison, density reduction, scale covariance, negative cell edges,
budget failures, numerical overflow, thin wall sweeps, moving/rotating vessels,
open-mouth spill trajectories and 1e12 world anchors.

Independent Codex review found pre-correction early stopping and overflowing
mean accumulation. Both were repaired with reproducing regressions; this is
CPU review evidence, not complete fluid/GPU validation. Final full suite passed
622 tests, zero skipped, in 61.590s; log
`.air-agents/full-suite-particle-foundation-20261002-v3.log`. Isolated checkpoint
30205ae contains the density reference and tests, not the complete water WIP.

Next integration must alternate density correction and actual moving-boundary
constraints while preserving all particles, then validate fixed-step liquid
motion, density error and leakage before porting the same algorithm to GPU.
These tests do not certify fluid conservation dynamics, rendering or speed.
The first liquid-step candidate was rejected after concrete contact-path
reproductions; see docs/water-liquid-step-review.md. Its repaired successor is
described below; the worker's original nine tests were not acceptance evidence.

## Current Rotating Liquid Prototype

The following current implementation supersedes the historical translational
limitations below. contact-response.mjs dispatches to translating-contact-response
for invariant cylinder geometry and rotating-contact-response for actual tilt.
Each remaining-time advance is CCD-certified; budget stalls and unresolved
clearance fail instead of skipping time. Final clearance is checked explicitly.
Pure axial spin uses cylinder symmetry, not costly changing-geometry sweeps.

liquid-step reconstructs velocity against all currently active wall/bottom
features at their actual final surface points. Historical transported normals
are not active constraints and previously injected false tangential velocity.
liquid-advance splits frozen pose intervals chronologically, charges failed
attempts against shared work budgets, and rolls back the entire frame on failure.
The caller must also commit external vessel state only after success.

Regressions include50particles over30frames at120Hz through0.25rad tilt,
final posed containment/contact velocity and axial-spin no-tangential-force
with collision work at most3 in the fixture. Full suite663PASS/zero skips58.454s
preceded removal of unused historical-contact bookkeeping; post-cleanup focused
suite39PASS/zero skips2.893s. Final full rerun663PASS/zero skips60.064s in
`.air-agents/full-suite-rotating-liquid-20261002-v5.log`.
Independent adaptive/control-flow review passed
bounded probes, not complete fluid dynamics. Strong curved motion can still
exhaust budgets. GPU, reconstructed liquid surface, viscosity/cohesion, two-way
Jolt coupling, glass optics and an interactive glass scene remain unfinished.

## Gameplay State Owner

`engine/water/liquid-session.mjs` connects vessel poses, seeded mass cells and
adaptive liquid stepping into a headless gameplay owner. `advance(dt,intent)`
commits vessel, particles and time together; a late child failure rolls back
the whole frame. Neighbor/collision budgets are shared across all root and
adaptive child attempts. Paused frames do not advance anything. Oversize frames
are rejected explicitly, not silently clamped or dropped.

Snapshots use `coordinateSpace: solver-local` with separate f64 `origin` world
metadata. Initial vessel position subtracts origin once; subsequent motion is
local, so centimeter/submillimeter deltas never add to trillion-meter anchors.
Snapshots copy mutable arrays/poses; callers cannot edit live solver state.
Reset restores the authored population and vessel, including time and mass.
`fixedStep` bounds root dt; frame partitioning is not a persistent fixed-clock
scheduler. The renderer must consume origin plus local pose/particle data without
reconstructing global f32 positions. No DOM, camera, Jolt or GPU ownership here.

Session regressions cover alias isolation/reset, actual moving-glass commit,
whole-frame rollback after an accepted child, pause, huge-origin equivalence
and50particles through0.25rad tilt using real density/contact solves. They do
not make the glass scene available or prove pour/full-tilt/GPU performance.

Independent Ramanujan review found no actionable session defect. Bounded probes
covered late-child neighbor/collision rollback, eight mixed-frame exact
covariance at1e12 with arbitrary initial orientation and nonzero offsets, plus
180degree x-axis tilt over240frames with gravity at0/4 density iterations.
No particle loss or negative glass clearance in those probes; this is not
arbitrary-motion or GPU certification. Full pre-controls suite669PASS/zero skips
55.643s in `.air-agents/full-suite-liquid-session-20261002-v1.log`.

`vessel-controls.mjs` maps portable grab intents to m/s and rad/s, not DOM
events. Right tilt is negative world-Z rotation because the vessel starts with
up along +Y; verify actual rim displacement, not only velocity sign. Shift
up/down lifts; primary deltas tilt; alternate drag translates vessel-local X/Z;
wheel lifts. Supplied pointer intent defaults to drag, explicit false ignores
stale deltas; concurrent active drags reject. Paused intent produces no motion.
Vector speed caps apply to the whole vector. Hosts must normalize wheel units,
manage grab/release/reset and exclude camera handlers while cameraConsumed.
These controls are not wired to the currently running applications yet.
Final integrated suite684PASS/zero skips60.620s in
`.air-agents/full-suite-liquid-session-controls-20261002-v2.log`. Actual mapper
to session probe advanced50particles and moved the top rim0.785393mm right.
This is CPU integration evidence, not browser/native FPS or glass appearance.

## Historical Translational Milestone

`liquid-step.mjs` predicts under gravity, resolves moving glass contact, alternates
Jacobi density projection with current-pose collision, then measures density
on the actual returned positions and reconstructs contact-constrained velocity.
`contact-response.mjs` follows remaining time in the translating vessel frame:
frictionless/inelastic response permits separation and sliding rather than
freezing at the first time of impact. Every recorded contact normal constrains
the reconstructed velocity, not just the last wall after touching the bottom.
Vessel carry is derived from the supplied pose displacement over dt.

Fixed orientation can be arbitrary. Actual changing orientation is explicitly
unsupported and returns a non-retryable implementation-limit failure; splitting
dt is not advertised as a fix for missing rotational response. Prediction or
density failures return the original state atomically; spills remain particles.
Neighbour, collision and event budgets are explicit; no auto-substepper exists.

Static-orientation CCD has certified cylinder/plane roots for the full finite
wall-height interval, including earliest floor/wall contact inside the cavity.
Rim/rotation/other paths retain conservative advancement. A convex-clearance
certificate may skip tracing a whole segment known to lie away from all glass;
neither method changes geometry or simply raises the iteration limit.
Near-tangent paths without exact circle roots still check the tolerance
envelope. Ill-conditioned local rays return unresolved and require rebasing;
perpendicular cancellation at trillion-meter offsets cannot certify clear.
The analytical pre-sample consumes iteration budget; maxIterations1 cannot
also evaluate a root contact.

Regressions include resting release, floor-to-wall sliding, raised floor carry,
fast translating wall confinement, bottom+wall velocity constraints, and a
276-particle fill over60 steps at120Hz without glass penetration/count loss.
This is CPU prototype evidence, not GPU performance or a visible glass scene.
Density may remain unconverged and is reported rather than hidden. Surface
cohesion/viscosity, two-way Jolt reactions, rotation, GPU and optics remain open.

Independent Euler review found lost earlier contact normals and floor grazing
budget stalls; both have reproducing regressions. Independent Avicenna review
found missed tangent tolerance, huge-ray conditioning and an uncounted initial
sample; all repaired/tested. The cylinder/floor shortcut has a separate
200-segment closed-form oracle, not only fluid settling tests.
Final focused suite29PASS/zero skips1.355s in
`.air-agents/liquid-step-response-20261002-v6.log`; full final suite646PASS/zero
skips60.079s in `.air-agents/full-suite-liquid-response-20261002-v6.log`.
