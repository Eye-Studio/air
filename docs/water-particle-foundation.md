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

Not yet implemented: prediction/gravity, velocities, viscosity, artificial
pressure/cohesion, boundary coupling, adaptive substeps, GPU execution,
surface reconstruction or actual glass interaction.

## Moving Glass Collision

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
reproductions; see docs/water-liquid-step-review.md. Do not integrate it based
on the worker's nine passing tests.
