# Implicit Floor Force Contract

## Reason For The Change

The ordinary mixed-boundary pour fails when the union of floor samples grows
beyond its global capacity. See `docs/glass-scene-boundary-coupling.md` for the
actual 483-particle failure. Increasing that capacity does not fix the scaling
problem. Preserve particle resolution, weighted energy, authored glass and
transaction rejection; do not disable capillarity or discard spilled mass.

## Exact Finite Geometry

For a frozen substep let h=3s and let H be the fixed floor lattice restricted to
centers within closed 2h of at least one fluid position. This is the existing
finite halo, not an infinite-floor energy. Floor centers have unit rest-volume
ratio. Real fluid and glass nodes retain their individual volume ratios.

The weighted kernel vanishes at distance h. Therefore:

- A force on a real node i needs only real neighbors and H nodes within h of i.
- Its pair weights need the densities of those neighbors, not their forces.
- A queried floor node q needs real neighbors within h and H neighbors within h.
- H membership is evaluated from the original frozen fluid positions within 2h
  of the candidate center. No union output or global floor force array is needed.

For fluid i, every floor node q within h is in H. Every floor node r within h
of q is also in H by the triangle inequality. This shortcut is valid only for
queries rooted at that fluid node, not arbitrary glass queries near a halo edge.

For glass i, a floor-density query follows i->q->r->fluid with maximum length
h+h+2h=4h. A complete real-node neighborhood of radius 4h around i therefore
contains all fluid membership witnesses needed by that query. Real density
evaluation itself needs at most a 3h fluid neighborhood. A future GPU path can
use a complete real-node CSR covering 4h plus conservative numerical padding,
and filter each individual operation by its original predicate. Strict 4h is
an ideal-geometric bound, not safe numerical admission: the CPU closed 2h band
already admits witnesses beyond it. GPU padding must additionally cover the
coordinate-aware outward membership allowance and rounded kernel links. A CSR
built only at h or 3h is insufficient for these nested queries.

Cache virtual densities by floor lattice index for one frozen evaluation.
Only floor nodes within h of real nodes need cached densities: a bound depends
on real-node count and a fixed local stencil, not the separation of spilled
particles. Nested membership checks must not populate a cache for every
visited neighbor or retain caches across physical substeps.

## Quantities Preserved

Use the same cubic kernel, epsilon, gamma coefficients, linear represented-area
weights and raw fluid/glass forces as
`engine/water/surface-energy-boundary-reference.mjs`. In particular, retain
solid-solid contributions and the finite halo boundary. Subtracting dry-solid
energy would be a different physical model and is not part of this change.

No total-energy or floor-reaction claim follows from computing only the real
forces. A moving halo membership is frozen for the substep just as it is in the
existing explicit model; the force excludes differentiation through selection.
The external fixed floor may absorb momentum. Summing fluid and glass forces
alone is not a zero-net-force assertion.

## Acceptance And Integration Gates

First compare the implicit real forces against explicit staging plus the
independent weighted oracle, including fractional anchors, separated fluid,
glass near halo boundaries and unequal glass volumes. The CPU staging oracle
and bounded all-pairs force oracle cover small cases only (512 combined nodes).
For larger full staged fixtures use the independent weighted complete-CSR test
oracle in `tests/boundary-energy-csr-reference.mjs`; cross-check its optional
volume ratios against the bounded all-pairs oracle before relying on it. Do not
truncate floor samples or increase the old all-pairs contract to make tests fit.
The CPU staging oracle
uses f64 centers and its own closed-ball band. WebGPU uses rounded f32 centers
and a larger coordinate-aware outward band; CPU equivalence is not GPU
equivalence. Preserve that distinction in the GPU membership implementation.

Before ordinary adoption require shared WGSL compilation and actual GPU force
comparisons, failed-publication rollback, glass-only reaction attribution,
fenced resource ownership, full real pour, matched simulation/render timing,
and inspected conserved optical spill. The dense optical surface budget is a
separate known failure. This contract does not close water/native/public gates.

## Implemented CPU Candidate (2026-10-05)

`engine/water/implicit-floor-force-reference.mjs` implements the frozen finite
halo's real forces. It copies real positions, validates separate volume ratios,
enumerates local support stencils, tests floor membership against frozen fluid,
and caches only queried local memberships/densities. Nested neighbor membership
does not populate an unbounded cache. Real counts remain bounded (512 fluid,
65536 combined real nodes); no floor sample capacity is exposed. The floor's
8-epsilon CPU outward halo band matches the existing staging predicate.

Cursor dbd7f071 completed one 395.89s assignment, two allowed files, no scope
violations. Coordinator integrated and corrected strict membership to the
existing outward band, excluded zero-kernel stencil cells before queries, and
added real-count guards. Codex Poincare independently reviewed the derivation:
strict 4h numerical closure and the old 512-node oracle limit were findings.
Both are addressed by the documented padded GPU requirement and executable
closure/large weighted-oracle regressions. This was a derivation review, not a
review or GPU execution of an implemented production shader.

Tests are `tests/water-implicit-floor-force.test.mjs`,
`tests/water-implicit-floor-neighborhood.test.mjs`,
`tests/water-implicit-floor-large.test.mjs`, and
`tests/water-weighted-csr-oracle.test.mjs`. The independent complete-CSR oracle
now accepts optional separate F/B volume arrays; omitted arrays preserve its
old equal-volume behavior. Small weighted energy/forces and finite differences
cross-check against the unchanged all-pairs oracle. Larger frozen full-floor
energy differentiates into the local real forces without reselecting the halo.

Actual authored seed: 483 fluid, 631 glass, 868 explicit floor nodes; local
force calculation queries 164 virtual densities, with matching fluid/glass
forces. Sixty-four separated floor spills require 29184 explicit floor nodes,
beyond the ordinary 16384 reserve, but local forces match independent isolated
spills without that reserve. Fractional anchors, unequal volumes, dry glass,
support transitions, and outward-band glass force are covered. Standalone CPU
wall observations were about144ms for the seed and288ms for separated spills;
these are slow verification calculations, NOT GPU timings or gameplay FPS.

Full1681 JS tests passed, zero failures, 39.9306s;
`.air-agents/implicit-floor-full-tests-20261005.log`. Web build passed,
`.air-agents/implicit-floor-build-20261005.log`. No active runtime source or
shader was changed, and no new browser/native performance acceptance occurred.
Ordinary glassBoundary=1 still uses the failing explicit producer. Next implement
the local formulation in shared GPU compute, prove rounded membership/gradient
equivalence, then replace that producer and rerun the full pour. No release or
Telegram diagnostic accompanies this CPU candidate.
