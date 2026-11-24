# Real Glass Pour Witness

## Reproduction

Serve repository root and open `/tests/glass-pour-gpu.html` in a WebGPU browser.
The diagnostic executes the actual shared runtime/shaders: 483 particles,
25ms frames, three substeps, four density iterations. Lift the vessel 9cm,
rotate 90 degrees over two seconds, then hold. Full particle/field readbacks
are diagnostic only, not part of normal rendering. The page reports normalized
shader hashes, checkpoints and rejected feedback. Unit interpolation/trajectory
checks: `node --test tests/glass-pour-diagnostic.test.mjs`.

## Floor-Connected Film Diagnostic (readback only)

`measureFloorConnectedFilm` on dense checkpoint fields reports:

- face-connected occupied components and floor contact footprint (XZ node area);
- directed lower/upper occupied volume of the single floor-connected component,
  or a labeled `converged-interval-midpoint` estimate with uncertainty when the
  enclosure converges;
- `connectedPuddleAccepted` only when connectivity is a single floor film and
  volume evidence includes both bounds (never an upper bound alone);
- `fragmented-drops` when multiple occupied or floor-contacting components exist;
- `out-of-domain` / `unmeasurable` when the floor misses the published lattice or
  enclosure fails — gaps are not filled.

Analytic Node cases cover a connected slab, two disconnected floor pillars, an
airborne fragment beside a floor blob, floor outside the field, and a thin film
whose small upper bound cannot pass a mass window alone. Authored 483-particle
`pourIntent` trajectory and existing field readbacks are unchanged; checkpoints
may attach `floorConnectedFilm`. This does not alter renderer/solver/defaults
and does not claim the invisible puddle is fixed.

## Actual Browser Evidence (2026-10-04)

RTX3060Ti browser WebGPU, repeat run saved in
`.air-agents/glass-real-pour-domain-20261004.json`.
At simulation t4s: 440/483 particles touch floor; 466 particle centers are below
the published isosurface threshold; only21 of329574 nodes exceed that threshold.
This is evidence of invisible sparse spill, NOT conserved visible volume.

Frame200 rejects surface with flags1 while physics root remains0. Committed
particle support bounds span x2.5544m, y0.09443m, z2.02746m. Even an unsnapped
8mm lattice requires approximately321x13x255=1064115 nodes, exceeding the
1048576 allocation. These CPU dimensions are diagnostic approximations, not
the shader's directed f32 planner; the excess is much larger than endpoint
rounding. Repeated runs fail around frame197..205 with the same shader hashes;
atomic accumulation changes the precise particle trajectory.

The shader's `surface_try_grow_plan` rejects oversized products before header
publication; the previous coherent view is retained. The failure is not evidence
of missing renderer alpha or an absent floor contact. GPU console errors were
empty. The diagnostic reports rejection rather than silently clipping mass.

## Next Physical Work

The compression-only PBF density projection does not supply fluid cohesion or
physical surface tension. Isolated poly6 contributions can lie below iso0.5,
so keeping particle count is insufficient to preserve rendered liquid volume.
Physical cohesion/boundary wetting and mass-aware local surface reconstruction
remain required. Surface-energy numerical prototypes are not enabled gameplay.
Increasing a dense allocation, lowering iso, coarsening pitch or drawing dots
does not meet the requested persistent physical puddle requirement.
Use this failing trajectory as a regression when integrating the actual solution.

Independent Cursor review glass-pour-root-cause-20261004-b845f7ec completed
70.039s with no edits/violations. It confirms the grow rejection and compression
clamp paths by static inspection, not GPU acceptance. Enabling artificial
pressure alone does not supply physical surface tension or visible mass proof.

## Unresolved Runtime Gates

Browser GPU pour + sparseVolume readback of `floorConnectedFilm` on the authored
483-particle trajectory remains OPEN (Node analytic gates only in this batch).
No Cargo/native/GPU/deploy claim.
