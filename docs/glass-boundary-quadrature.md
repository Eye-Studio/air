# Authored glass volume quadrature (CPU)

CPU geometry only. `engine/water/glass-boundary-quadrature.mjs` builds a
bounded cylindrical partition of the **authored hollow-cylinder solid** from
`engine/water/vessel.mjs`. It does not run on the GPU, does not replace
equal-volume SPH masses, and is not a Jolt/pressure/gameplay gate.

## Algorithm

Solid in vessel-local meters, two disjoint pieces:

- Bottom disk: radius `[0, outerRadius]`, `y ∈ [0, bottomThickness]`.
- Annular wall: radius `[innerRadius, outerRadius]`,
  `y ∈ [bottomThickness, height]`. The mouth stays open; the cavity is empty.

Each piece is split into cylindrical cells whose radial width, axial height
and **outer arc** `r1·Δθ` are `≤ maxStep` (default `0.008` m). Slice counts
are `ceil(length / maxStep)` on the exact interval, then equal subintervals.
One representative sits strictly inside the cell: axial/angular midpoints,
radius `sqrt((r0²+r1²)/2)`. Cell volume is the exact sector
`π(r1²-r0²)·Δy / Nθ`, stored as a positive normal `f32`. Positions are
local `Float32` `vec4` with **opaque `w = 0`** (not mass).

`analyticVolume` is the closed-form solid
`π·outer²·bottom + π(outer²-inner²)·(height-bottom)`.
`representedVolume` sums the stored `f32` cell volumes in `f64`.
`volumeError` is the absolute difference. Default 3 mm / 8 mm step:
631 samples, relative error `3.23e-8`. Refinement 4 mm: 2383 samples,
`5.67e-9`. Independent tests admit `|error| / analyticVolume ≤ 2e-6`
as the documented `f32` accumulation bound, not a GPU or solver residual.

Preflight: dimensions must be finite with `outer > inner`,
`0 < bottom < height`, extents `≤ 4096` m, `maxStep > 0` with
`Math.fround(maxStep) > 0`, and `maxSamples` an integer in `1…65536`.
Radial/axial/angular counts that are not safe integers fail. Estimated
sample totals are summed over a bounded number of rings (`≤ maxSamples`)
**before** allocation; exceeding `maxSamples` or overflowing throws. There
is no truncated prefix.

After `f32` rounding, each midpoint must remain strictly inside the authored
solid (`signed distance < 0`). Geometry that cannot keep samples in glass
is rejected rather than emitting cavity, exterior, or surface-only points.

Inputs are read as numbers and not mutated. Pose, velocity and other vessel
padding do not enter the local samples.

## Evidence

```text
node --test tests/water-glass-boundary-quadrature.test.mjs
```

Covered: default 3 mm wall vs independent analytic total; refinement;
thin-wall admission (`50 μm`) or explicit precision rejection (`1e-20` m
wall); no cavity / open top; `w = 0`; pose-padding independence; unmutated
inputs; budget exact-fit vs `n-1`; `maxSamples`/`maxStep`/dimension
pathologies. These are Node CPU checks, not WebGPU, native, or FPS.

## Explicit missing gates

This module does **not** provide:

- volume-weighted GPU boundary upload, neighbor CSR, or force kernels
- pressure / solid-density coupling, CCD, or mass-in-`w`
- transactional Jolt reaction/torque
- gameplay pour, film, puddle, or spill-mass windows
- floor voxels (see `docs/liquid-floor-boundary.md`)
- equal-weight 8 mm wall dots as a substitute for 3 mm glass volume

Coordinator surface-energy CPU references remain in disjoint files.
