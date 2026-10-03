# Sparse Liquid Surface Allocation

2026-10-03 CPU allocation reference, not a rendered water feature. Physical
density remains unchanged. This supports a finer geometric surface without
allocating its complete spill bounding box; it does not choose a new surface
model, conserve its occupied volume, compile a shader or measure frame time.

## Contract

`engine/water/surface-bricks.mjs` accepts finite local vec4 particles, an f32
metric pitch and influence radius, and bounded node/candidate-work capacities.
Default pitch is2mm, brick core is8cells, including9cubed border nodes. Each
16byte signed integer descriptor contains brick x/y/z and contiguous node offset.
Ordering is z/y/x and independent of particle order. Duplicate particles consume
candidate work but cannot duplicate storage. The returned typed buffer is owned
by the caller; freezing its wrapper does not make its elements immutable.

The node coordinate is `f32(step * (brickIndex * cellsPerBrick + localIndex))`.
Do not replace it with rounded brick origin plus a rounded local displacement:
those expressions can disagree at shared borders. Global integer indices stay
in the exactly representable f32 range; every allocated axis checks finite,
strictly increasing f32 coordinates. Influence endpoints are bracketed using
actual rounded lattice coordinates, not only real-valued floor/ceil arithmetic.

The allocator conservatively covers influence AABBs, including negative and
exact-boundary coordinates. This deliberately allocates some nodes outside a
spherical influence. Candidate visits and unique node storage are separate
bounded resources. Exhaustion throws before publishing a packet: no coarsening,
particle omission or partial successful allocation. Coordinates beyond the
rebased4km local range reject. Empty particles require zero bricks.

## Actual Pour Allocation

`node native/tools/inspect-liquid-surface-bricks.mjs
.air-agents/glass-energy-pour-results.json .008` examines the last successful
fluid snapshot. It rejects failed flags, malformed records, JSON nulls and holes.
The final480step energy-pour snapshot has483particles:

| Influence | Bricks | Nodes | Scalar bytes | vec4 bytes |
| --- | ---: | ---: | ---: | ---: |
| 6mm | 1220 | 889380 | 3557520 | 14230080 |
| 8mm | 3144 | 2291976 | 9167904 | 36671616 |
| 16mm | rejected | over4194304 node cap | not allocated | not allocated |

The8mm case visits3864candidate bricks and has50304descriptor bytes. These are
CPU allocation measurements, not GPU residency, surface volume or performance.
Neither6mm nor8mm is an accepted reconstruction support: the eventual surface
model must prove its influence bound, volume and contact/optical semantics.
Do not silently shorten16mm physical support to fit this layout.

## Verification And Next Integration

Six focused tests cover deterministic ordering, sampled independent influence
coverage, all shared-border nodes, empty input, capacity rejection and invalid
metadata. Full898JS tests and production build pass. Independent Codex review
found three concrete defects: infinite endpoint coordinates for huge pitch,
sparse array addresses escaping validation, and unbounded snapshot copying
before particle-count validation. All have explicit regression tests.

Next: define the mass-aware geometric field independently of solver density,
implement GPU sparse allocation/reconstruction and a sparse ray reader, then
measure occupied volume and evolving glass-scene images/frame time. Replacing
the old density surface with uncalibrated sphere blobs is not acceptance.
